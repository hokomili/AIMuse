import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject, Variant } from '@aimuse/core';
import type { HumanVariantComparison, HumanVariantRequest } from '../../src/common/human-variants';
import { activeVariantFrame, variantProjectFrame, type VariantReview } from '../../src/renderer/variant-dialog-model';
import '../../src/renderer/styles.css';

type GrooveRequest = Extract<HumanVariantRequest, { action: 'groove-midi-notes' }>;
export type VariantGrooveSeed = { project: AIMuseProject; variantId: string; comparison: HumanVariantComparison };
type Props = { project: AIMuseProject; variant?: Variant; review?: VariantReview; disabled: boolean; onSave(request: GrooveRequest): Promise<void> };
const modules = import.meta.glob<{ VariantMidiGrooveDraft: ComponentType<Props> }>('../../src/renderer/VariantMidiGrooveDraft.tsx', { eager: true });
const Card = Object.values(modules)[0]?.VariantMidiGrooveDraft;
export interface VariantGrooveHarnessState { seed: VariantGrooveSeed; requests: GrooveRequest[]; settled: number; visible: boolean; componentAvailable: boolean }
export interface VariantGrooveHarness {
  get(): VariantGrooveHarnessState;
  observe(seed: VariantGrooveSeed): void;
  hold(outcome: 'resolve' | 'reject'): void;
  release(index?: number): void;
  mount(value: boolean): void;
}
declare global {
  interface Window {
    __variantGrooveSeed: VariantGrooveSeed;
    __variantGrooveValidate(request: unknown): Promise<unknown>;
    __variantGrooveHarness: VariantGrooveHarness;
  }
}
export function VariantGrooveHarnessApp() {
  const [seed, setSeed] = useState(window.__variantGrooveSeed), [visible, setVisible] = useState(true);
  const state = useRef<VariantGrooveHarnessState>({ seed: structuredClone(seed), requests: [], settled: 0, visible: true, componentAvailable: Boolean(Card) });
  const held = useRef<'resolve' | 'reject' | undefined>(undefined), releases = useRef(new Map<number, () => void>());
  useEffect(() => {
    window.__variantGrooveHarness = {
      get: () => structuredClone(state.current),
      observe: next => { const copy = structuredClone(next); state.current.seed = copy; setSeed(copy); },
      hold: outcome => { held.current = outcome; },
      release: (index = 0) => releases.current.get(index)?.(),
      mount: value => { state.current.visible = value; setVisible(value); },
    };
  });
  const variant = seed.project.variants[seed.variantId];
  const review = useMemo<VariantReview | undefined>(() => {
    const expectedVariant = activeVariantFrame(seed.project.variants[seed.variantId]);
    return expectedVariant ? { observedProject: seed.project, expectedProject: variantProjectFrame(seed.project), expectedVariant, comparison: seed.comparison } : undefined;
  }, [seed]);
  const save = async (request: GrooveRequest) => {
    const index = state.current.requests.length, outcome = held.current; held.current = undefined;
    state.current.requests.push(structuredClone(request));
    const gate = outcome ? new Promise<void>(resolve => { releases.current.set(index, resolve); }) : undefined;
    await window.__variantGrooveValidate(request);
    if (gate) await gate;
    state.current.settled++; releases.current.delete(index);
    if (outcome === 'reject') throw new Error('Fixture proposal request failed.');
  };
  return <main className="variants-dialog" style={{ width: 'min(960px,100%)', maxHeight: 'none', margin: '12px auto', overflow: 'visible' }}>
    <h2>Captured Groove proposal</h2><p>Focused actual card and production capture/producer with explicit scoped fixture observations. Native/service acceptance is separate.</p>
    <div className="variants-columns"><aside className="variants-controls"><p>Main: {seed.project.name}</p><p>Variant: {variant?.name}</p><p>Main and variant observations are retained until explicit Save.</p></aside><div className="variants-review">
      {visible && (Card ? <Card key={JSON.stringify([seed.project.id, seed.project.createdAt, variant?.id, variant?.createdAt])} project={seed.project} variant={variant} review={review} disabled={false} onSave={save} /> : <p>Groove source component is unavailable in this checkout.</p>)}
    </div></div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<VariantGrooveHarnessApp />);
