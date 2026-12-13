import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject, MidiClip, ProjectTransaction } from '@aimuse/core';
import type { UiEditOptions } from '../../src/renderer/editor-helpers';
import { MidiTransformEditor } from '../../src/renderer/MidiTransformEditor';
import '../../src/renderer/styles.css';

export type GrooveSeed = { project: AIMuseProject; clipId: string; selection: string[] };
export type GrooveHarnessState = GrooveSeed & { calls: { edit: ProjectTransaction; options?: UiEditOptions }[]; settled: number; mounted: boolean };
export interface GrooveHarness {
  get(): GrooveHarnessState;
  observe(project: AIMuseProject, clipId?: string): void;
  select(ids: string[]): void;
  delay(outcome: 'success' | 'false' | 'throw'): void;
  release(): void;
  mount(value: boolean): void;
}
declare global {
  interface Window {
    __grooveSeed: GrooveSeed;
    __grooveApply(input: { project: AIMuseProject; edit: ProjectTransaction }): Promise<AIMuseProject>;
    __grooveHarness: GrooveHarness;
  }
}
function Harness() {
  const [seed, setSeed] = useState(window.__grooveSeed), [visible, setVisible] = useState(true);
  const state = useRef<GrooveHarnessState>({ ...structuredClone(seed), calls: [], settled: 0, mounted: true });
  const delay = useRef<{ outcome: 'success' | 'false' | 'throw'; release?: () => void } | undefined>(undefined);
  const observe = (project: AIMuseProject, clipId = state.current.clipId) => {
    state.current.project = structuredClone(project); state.current.clipId = clipId;
    setSeed({ project: structuredClone(project), clipId, selection: [...state.current.selection] });
  };
  useEffect(() => {
    window.__grooveHarness = {
      get: () => structuredClone(state.current),
      observe,
      select: ids => { state.current.selection = [...ids]; setSeed(old => ({ ...old, selection: [...ids] })); },
      delay: outcome => { delay.current = { outcome }; },
      release: () => delay.current?.release?.(),
      mount: value => { state.current.mounted = value; setVisible(value); },
    };
  });
  const apply = async (edit: ProjectTransaction, options?: UiEditOptions) => {
    state.current.calls.push(structuredClone({ edit, options }));
    const owner = structuredClone(state.current.project), request = delay.current;
    if (request) await new Promise<void>(resolve => { request.release = resolve; });
    delay.current = undefined; state.current.settled++;
    if (request?.outcome === 'throw') throw new Error('Fixture Groove transport rejected.');
    if (request?.outcome === 'false') return false;
    const next = await window.__grooveApply({ project: owner, edit });
    if (state.current.project.id === owner.id && state.current.project.createdAt === owner.createdAt && state.current.clipId === (edit.operations[0] as { clipId: string }).clipId) observe(next);
    return true;
  };
  const clip = seed.project.clips[seed.clipId] as MidiClip;
  return <main style={{ maxWidth: 960, margin: '0 auto', padding: 12, color: '#e7e7ef', background: '#14151d' }}>
    <h2>MIDI editor · Groove</h2><p>Focused actual transformation component; native playback is outside this fixture.</p>
    {visible && <MidiTransformEditor project={seed.project} clip={clip} selectedNoteIds={seed.selection} onApply={apply} />}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
