import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject } from '@aimuse/core';
import type { HumanVariantComparison, HumanVariantRequest } from '../../src/common/human-variants';
import { VariantAutomationPointGroupMoveDraft } from '../../src/renderer/VariantAutomationPointGroupMoveDraft';
import { VariantAutomationPointGroupScaleDraft } from '../../src/renderer/VariantAutomationPointGroupScaleDraft';
import { VariantAutomationPointGroupDuplicationDraft } from '../../src/renderer/VariantAutomationPointGroupDuplicationDraft';
import { VariantAutomationPointGroupPropertyDraft } from '../../src/renderer/VariantAutomationPointGroupPropertyDraft';
import { VariantAutomationPointGroupRemovalDraft } from '../../src/renderer/VariantAutomationPointGroupRemovalDraft';
import type { VariantReview } from '../../src/renderer/variant-dialog-model';
import '../../src/renderer/styles.css';

export interface GenericGroupFallbackEntry { project: AIMuseProject; variantId: string; expectedProject: VariantReview['expectedProject']; expectedVariant: VariantReview['expectedVariant']; comparison: HumanVariantComparison }
export interface GenericGroupFallbackSeed { entries: GenericGroupFallbackEntry[]; projectId: string }
interface LiveEntry extends GenericGroupFallbackEntry { observedProject: AIMuseProject }
export interface GenericGroupFallbackHarness {
  get(): { entries: GenericGroupFallbackEntry[]; projectId: string; mounted: boolean; busy: boolean; calls: number };
  publish(entry: GenericGroupFallbackEntry, compared: boolean): void;
  select(id: string): void;
  mount(value: boolean): void;
  hydrate(seed: GenericGroupFallbackSeed): void;
}
declare global {
  interface Window {
    __genericGroupFallbackSeed: GenericGroupFallbackSeed;
    __genericGroupFallbackHarness: GenericGroupFallbackHarness;
    __genericGroupFallbackBridge(request: Extract<HumanVariantRequest, { action: 'move-automation-points' | 'scale-automation-points' | 'duplicate-automation-points' | 'edit-automation-point-group' | 'delete-automation-points' }>): Promise<{ project?: AIMuseProject }>;
    __genericGroupFallbackUnexpected: string[];
  }
}
function live(seed: GenericGroupFallbackSeed): LiveEntry[] { return seed.entries.map(entry => ({ ...entry, observedProject: entry.project })); }
export function Harness() {
  const [entries, setEntries] = useState(() => live(window.__genericGroupFallbackSeed)), [projectId, setProjectId] = useState(window.__genericGroupFallbackSeed.projectId), [mounted, setMounted] = useState(true), [busy, setBusy] = useState(false);
  const pending = useRef(false), calls = useRef(0), latest = useRef({ entries, projectId, mounted, busy });
  useLayoutEffect(() => { latest.current = { entries, projectId, mounted, busy }; }, [entries, projectId, mounted, busy]);
  const entry = entries.find(value => value.project.id === projectId), project = entry?.project, variant = entry && project?.variants[entry.variantId];
  const review = useMemo(() => entry ? { observedProject: entry.observedProject, expectedProject: entry.expectedProject, expectedVariant: entry.expectedVariant, comparison: entry.comparison } : undefined, [entry]);
  useLayoutEffect(() => {
    window.__genericGroupFallbackHarness = {
      get: () => structuredClone({ ...latest.current, calls: calls.current }),
      publish: (next, compared) => setEntries(previous => previous.map(value => value.project.id === next.project.id ? { ...next, observedProject: compared ? next.project : value.observedProject } : value)),
      select: setProjectId, mount: setMounted,
      hydrate: seed => { setEntries(live(seed)); setProjectId(seed.projectId); },
    };
  }, []);
  const save = async (request: Extract<HumanVariantRequest, { action: 'move-automation-points' | 'scale-automation-points' | 'duplicate-automation-points' | 'edit-automation-point-group' | 'delete-automation-points' }>) => {
    if (pending.current) throw new Error('Controlled parent is already awaiting a generic group proposal.');
    pending.current = true; setBusy(true); calls.current++;
    const birth = project?.createdAt;
    try {
      const response = await window.__genericGroupFallbackBridge(structuredClone(request));
      if (response.project) {
        const returned = response.project;
        setEntries(previous => previous.map(value => value.project.id === returned.id && value.project.createdAt === birth && returned.createdAt === birth && returned.revision >= value.project.revision ? { ...value, project: structuredClone(returned) } : value));
      }
    } finally { pending.current = false; setBusy(false); }
  };
  return <main className="variant-zone-fixture">
    <style>{'html,body,#root{height:auto;min-height:100%;overflow:auto}.variant-zone-fixture{padding:16px;max-width:1040px;margin:auto}.variant-zone-fixture h1{font-size:18px}.variant-zone-fixture>p{font-size:12px}.variant-zone-fixture .variants-lyric-draft{width:100%;box-sizing:border-box}'}</style>
    <h1>Generic automation groups without Sampler data</h1>
    <p>Five actual group forms and producers with generic utility metadata. Controlled request delivery returns no effects; actual Main and opaque admission are checked separately. No native or media service.</p>
    <section className="variants-dialog">{mounted && project && variant && <><VariantAutomationPointGroupMoveDraft key={JSON.stringify([project.id, project.createdAt, variant.id, variant.createdAt, 'Move'])} project={project} variant={variant} review={review} disabled={busy} onSave={save} /><VariantAutomationPointGroupScaleDraft key={JSON.stringify([project.id, project.createdAt, variant.id, variant.createdAt, 'Scale'])} project={project} variant={variant} review={review} disabled={busy} onSave={save} /><VariantAutomationPointGroupDuplicationDraft key={JSON.stringify([project.id, project.createdAt, variant.id, variant.createdAt, 'Duplication'])} project={project} variant={variant} review={review} disabled={busy} onSave={save} /><VariantAutomationPointGroupPropertyDraft key={JSON.stringify([project.id, project.createdAt, variant.id, variant.createdAt, 'Property'])} project={project} variant={variant} review={review} disabled={busy} onSave={save} /><VariantAutomationPointGroupRemovalDraft key={JSON.stringify([project.id, project.createdAt, variant.id, variant.createdAt, 'Removal'])} project={project} variant={variant} review={review} disabled={busy} onSave={save} /></>}</section>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
