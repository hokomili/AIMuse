import { useMemo, useState } from 'react';
import { Check, Drum, KeyboardMusic, Layers3, Waves, X } from 'lucide-react';
import type { AIMuseProject, MidiClip } from '@aimuse/core';
import { HUMAN } from './editor-helpers';
import { compileStarter, starterNames, StarterSchema, type StarterKind } from '../common/music-starters';
import { ModalDialog } from './ModalDialog';

const groups = [
  { title: 'Instruments', items: ['chords', 'drums'], icon: KeyboardMusic },
  { title: 'Sound effects', items: ['pickup', 'confirm', 'impact'], icon: Waves },
  { title: 'Game loops', items: ['explore', 'chase'], icon: Layers3 },
] as const;
const details: Record<StarterKind, string> = {
  chords: 'Four electric piano chords with a soft, sustained voicing.',
  drums: 'A syncopated kick, snare and hi-hat pattern repeated four times.',
  pickup: 'Three quick rising tones with a ringing finish.',
  confirm: 'A short two-note response for a menu action.',
  impact: 'A falling bass hit with a short release.',
  explore: 'An open melody over sustained bass. Pairs with Chase at the same tempo.',
  chase: 'A faster variation on Exploration with pulsing bass and a drum layer.',
};

function Pattern({ clips }: { clips: MidiClip[] }) {
  return <svg className="starter-pattern" viewBox="0 0 360 126" aria-hidden="true">
    {Array.from({ length: 17 }, (_, i) => <path key={i} d={`M${i * 22.5},0v126`} stroke="currentColor" opacity={i % 4 ? .07 : .2} />)}
    {clips.map((clip, i) => {
      const notes = Object.values(clip.notes);
      const pitches = notes.map(n => n.pitch);
      const low = Math.min(...pitches), span = Math.max(1, Math.max(...pitches) - low);
      const height = 110 / clips.length;
      const period = clip.loopLengthTicks ?? clip.durationTicks;
      const scale = 340 / clip.durationTicks;
      return <g key={clip.id} fill={['#b8f788', '#9ca8ff', '#f9ba70'][i]} transform={`translate(10 ${8 + i * height})`}>
        {Array.from({ length: clip.durationTicks / period }, (_, j) => notes.map(n =>
          <rect key={n.id + j} x={(n.startTick + j * period) * scale} y={5 + (1 - (n.pitch - low) / span) * (height - 16)}
            width={Math.max(2, n.durationTicks * scale - 1)} height={clips.length === 1 ? 6 : 3.8} rx="1.6" />))}
      </g>;
    })}
  </svg>;
}

export type StarterOptions = { kind: StarterKind; at: number; variants?: number; transpose?: number };

export function StarterLibrary({ project, tick, busy, close, insert }: {
  project: AIMuseProject; tick: number; busy: boolean; close(): void; insert(options: StarterOptions): void;
}) {
  const [kind, select] = useState<StarterKind>(project.kind === 'sfx' ? 'pickup' : 'chords');
  const [shift, setShift] = useState(0);
  const [count, setCount] = useState(3);
  const [playhead] = useState(Math.max(0, Math.round(tick)));
  const [append, setAppend] = useState(Boolean(Object.keys(project.clips).length));
  const cue = kind === 'pickup' || kind === 'confirm' || kind === 'impact';
  const loop = kind === 'explore' || kind === 'chase';
  const end = useMemo(() => Object.values(project.clips).reduce((last, clip) =>
    Math.max(last, clip.startTick + clip.durationTicks), 0), [project.clips]);
  const at = append ? Math.ceil(end / 3840) * 4 : playhead / 960;
  const choices = { kind, at, variants: cue ? count : undefined, transpose: kind === 'drums' ? 0 : shift };
  const clips = useMemo(() => compileStarter(StarterSchema.parse({ kind }), HUMAN).operations
    .flatMap(op => op.kind === 'clip.add' && op.clip.kind === 'midi' ? [op.clip] : []), [kind]);
  const valid = StarterSchema.safeParse(choices).success;
  return <ModalDialog labelledBy="starter-title" describedBy="starter-description" onDismiss={close}>
    <section className="starter-library">
      <header><h2 id="starter-title">Insert a starter</h2><button aria-label="Close starters" onClick={close}><X size={18} /></button></header>
      <div className="starter-columns">
        <div className="starter-list">{groups.map(group => <div key={group.title}>
          <strong>{group.title}</strong>
          {group.items.map(item => {
            const Icon = item === 'drums' ? Drum : group.icon;
            return <button key={item} data-modal-initial-focus={item === kind || undefined} aria-pressed={item === kind} onClick={() => select(item)}>
              <Icon size={16} />{starterNames[item]}{kind === item && <Check size={15} />}
            </button>;
          })}
        </div>)}</div>
        <div className="starter-info">
          <Pattern clips={clips} />
          <h3>{starterNames[kind]}</h3>
          <p id="starter-description">{details[kind]} {cue || loop ? 'WAV export includes the full mix in this range.' : ''}</p>
          <div className="starter-settings">
            <label>Place at<select value={append ? 'end' : 'playhead'} onChange={event => setAppend(event.target.value === 'end')}>
              <option value="playhead">Playhead</option><option value="end">After last clip</option>
            </select></label>
            {kind !== 'drums' && <label>Pitch<select value={shift} onChange={event => setShift(Number(event.target.value))}>
              {Array.from({ length: 25 }, (_, i) => <option key={i} value={i - 12}>{i > 12 ? '+' : ''}{i - 12} st</option>)}
            </select></label>}
            {cue && <label>Variants<select value={count} onChange={event => setCount(Number(event.target.value))}>
              {Array.from({ length: 16 }, (_, i) => <option key={i}>{i + 1}</option>)}
            </select></label>}
          </div>
        </div>
      </div>
      <footer><span role="status">{valid ? `${clips.length} ${clips.length === 1 ? 'track' : 'tracks'} · ${cue ? '1 beat' : '16 beats'}${loop ? ' · Loop WAV' : cue ? ' · WAV variations' : ''}` : 'Choose an earlier position.'}</span>
        <button onClick={close}>Cancel</button><button className="primary" disabled={busy || !valid} onClick={() => insert(choices)}>Insert starter</button>
      </footer>
    </section>
  </ModalDialog>;
}
