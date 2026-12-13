import { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import { useClipClipboard } from '../../src/renderer/use-clip-clipboard';
import { ClipPasteForm } from '../../src/renderer/ClipPasteForm';
import '../../src/renderer/styles.css';

export interface CrossMidiSeed { project: AIMuseProject; second: AIMuseProject }
export interface CrossMidiHarness { get(): unknown; publish(project: AIMuseProject): void; select(project: AIMuseProject): void; mount(value: boolean): void }
declare global {
  interface Window {
    __crossMidiSeed: CrossMidiSeed; __crossMidiHarness: CrossMidiHarness; __crossMidiState?: () => unknown;
    __crossMidiBridge(name: string, args: unknown[]): Promise<{ ok?: boolean; project?: AIMuseProject }>;
  }
}
function Stage({ project, publish }: { project: AIMuseProject; publish(project: AIMuseProject): void }) {
  const scope = useRef<HTMLElement>(null), busyGate = useRef(false), [notices, setNotices] = useState<string[]>([]), [pasted, setPasted] = useState<unknown[]>([]);
  const clipboard = useClipClipboard({ project, ids: [], defaultTick: 7000, scope, busyGate, blocked: () => false, onBegin: () => undefined,
    onApply: async (edit: ProjectTransaction) => { const result = await window.__crossMidiBridge('apply', [structuredClone(edit)]); if (result.project) publish(result.project); return result.ok === true; },
    onCut: () => { throw new Error('Cut outside cross-project fixture.'); }, onPaste: paste => setPasted(previous => [...previous, paste]), notify: message => setNotices(previous => [...previous, message]) });
  useLayoutEffect(() => { window.__crossMidiState = () => structuredClone({ project, busy: clipboard.busy, draft: clipboard.draft, notices, pasted, lockStatus: clipboard.lockStatus }); });
  useLayoutEffect(() => () => { window.__crossMidiState = undefined; }, []);
  return <section ref={scope} className="timeline-panel" aria-label="Controlled clipboard scope">
    <button onClick={event => clipboard.action('paste', event.currentTarget)}>Paste clips</button>
    <ClipPasteForm clipboard={clipboard} />
    <p role="status" aria-label="Clipboard notices">{notices.join(' ')}</p>
  </section>;
}
export function Harness() {
  const [project, setProject] = useState(window.__crossMidiSeed.project), [mounted, setMounted] = useState(true), latest = useRef({ project, mounted });
  useLayoutEffect(() => { latest.current = { project, mounted }; });
  useLayoutEffect(() => {
    window.__crossMidiHarness = { get: () => structuredClone({ ...latest.current, stage: window.__crossMidiState?.() }), publish: next => setProject(previous => previous.id === next.id ? next : previous), select: setProject, mount: setMounted };
  }, []);
  return <main className="cross-midi-fixture"><style>{'html,body,#root{height:auto;min-height:100%;overflow:auto}.cross-midi-fixture{padding:16px;max-width:1040px;margin:auto}.cross-midi-fixture .timeline-panel{display:block;overflow:visible}.cross-midi-fixture .clip-paste-form{margin-top:12px}.cross-midi-fixture h1{font-size:18px}'}</style>
    <h1>Cross-project MIDI clip Paste</h1><p>Actual Paste form, clipboard hook and styles. Controlled clipboard/lease and Node Core delivery; Main is checked separately.</p>
    {mounted && <Stage key={project.id} project={project} publish={next => setProject(previous => previous.id === next.id ? next : previous)} />}
    <button>Outside clipboard scope</button>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
