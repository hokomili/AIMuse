import { useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { EngineStatus, AIMuseDesktopAPI } from '../../src/common/contracts';
import { EngineReadouts } from '../../src/renderer/EngineReadouts';
import '../../src/renderer/styles.css';
export type CallbackFixtureState = { audioStatus?: EngineStatus['audio']; pending: boolean; error?: string; latencySamples: number; sampleRate: number; mounted: boolean };
declare global { interface Window {
  __callbackSeed: CallbackFixtureState;
  __callbackAudio: number; __callbackIpc: number;
  __callbackFixture: { read(): { state: CallbackFixtureState; checks: number; outsideClicks: number }; push(value: Partial<CallbackFixtureState>): void };
} }
function Harness() {
  const [state, setState] = useState<CallbackFixtureState>(() => structuredClone(window.__callbackSeed));
  const [checks, setChecks] = useState(0), [outsideClicks, setOutsideClicks] = useState(0);
  useLayoutEffect(() => { window.__callbackFixture = { read: () => structuredClone({ state, checks, outsideClicks }), push: next => setState(current => ({ ...current, ...next })) }; }, [state, checks, outsideClicks]);
  return <main className="callback-fixture">
    <h1>Controlled callback report fixture</h1>
    <p>Actual engine readouts and ModalDialog. Host data uses a controlled child/RPC; the app, native service and audio are not started.</p>
    <button id="callback-outside" type="button" onClick={() => setOutsideClicks(value => value + 1)}>Outside focus</button>
    <div className="callback-fixture-header" aria-label="Engine readouts fixture">
      {state.mounted && <EngineReadouts audioStatus={state.audioStatus} pending={state.pending} error={state.error} onCheckStatus={async () => { setChecks(value => value + 1); }} latencySamples={state.latencySamples} sampleRate={state.sampleRate} />}
    </div>
  </main>;
}
window.aimuse = new Proxy({}, { get() { return () => { window.__callbackIpc++; throw new Error('Real IPC is outside this renderer fixture.'); }; } }) as AIMuseDesktopAPI;
createRoot(document.getElementById('root')!).render(<Harness />);
