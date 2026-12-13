import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject } from '@aimuse/core';
import type { HumanVariantComparison, HumanVariantRequest } from '../../src/common/human-variants';
import { VariantAutomationLaneCreationDraft } from '../../src/renderer/VariantAutomationLaneCreationDraft';
import { VariantAutomationPointCreationDraft } from '../../src/renderer/VariantAutomationPointCreationDraft';
import type { VariantReview } from '../../src/renderer/variant-dialog-model';
import '../../src/renderer/styles.css';

export interface VariantZoneCreationEntry { project: AIMuseProject; variantId: string; expectedProject: VariantReview['expectedProject']; expectedVariant: VariantReview['expectedVariant']; comparison: HumanVariantComparison }
export interface VariantZoneCreationSeed { entries: VariantZoneCreationEntry[]; projectId: string }
interface LiveEntry extends VariantZoneCreationEntry { observedProject: AIMuseProject }
export interface VariantZoneCreationHarness {
  get(): { entries: VariantZoneCreationEntry[]; projectId: string; mounted: boolean; busy: boolean; calls: number };
  publish(entry: VariantZoneCreationEntry, compared: boolean): void;
  select(id: string): void;
  mount(value: boolean): void;
  hydrate(seed: VariantZoneCreationSeed): void;
}
declare global {
  interface Window {
    __variantZoneCreationSeed: VariantZoneCreationSeed;
    __variantZoneCreationHarness: VariantZoneCreationHarness;
    __variantZoneCreationBridge(request: Extract<HumanVariantRequest, { action: 'add-automation-lane' | 'add-automation-point' }>): Promise<{ project?: AIMuseProject }>;
    __variantZoneCreationUnexpected: string[];
  }
}
function live(seed: VariantZoneCreationSeed): LiveEntry[] { return seed.entries.map(entry => ({ ...entry, observedProject: entry.project })); }
export function Harness() {
  const [entries, setEntries] = useState(() => live(window.__variantZoneCreationSeed)), [projectId, setProjectId] = useState(window.__variantZoneCreationSeed.projectId), [mounted, setMounted] = useState(true), [busy, setBusy] = useState(false);
  const pending = useRef(false), calls = useRef(0), latest = useRef({ entries, projectId, mounted, busy });
  useLayoutEffect(() => { latest.current = { entries, projectId, mounted, busy }; }, [entries, projectId, mounted, busy]);
  const entry = entries.find(value => value.project.id === projectId), project = entry?.project, variant = entry && project?.variants[entry.variantId];
  const review = useMemo(() => entry ? { observedProject: entry.observedProject, expectedProject: entry.expectedProject, expectedVariant: entry.expectedVariant, comparison: entry.comparison } : undefined, [entry]);
  useLayoutEffect(() => {
    window.__variantZoneCreationHarness = {
      get: () => structuredClone({ ...latest.current, calls: calls.current }),
      publish: (next, compared) => setEntries(previous => previous.map(value => value.project.id === next.project.id ? { ...next, observedProject: compared ? next.project : value.observedProject } : value)),
      select: setProjectId, mount: setMounted,
      hydrate: seed => { setEntries(live(seed)); setProjectId(seed.projectId); },
    };
  }, []);
  const save = async (request: Extract<HumanVariantRequest, { action: 'add-automation-lane' | 'add-automation-point' }>) => {
    if (pending.current) throw new Error('Controlled parent is already awaiting a creation proposal.');
    pending.current = true; setBusy(true); calls.current++;
    const birth = project?.createdAt;
    try {
      const response = await window.__variantZoneCreationBridge(structuredClone(request));
      if (response.project) {
        const returned = response.project;
        setEntries(previous => previous.map(value => value.project.id === returned.id && value.project.createdAt === birth && returned.createdAt === birth && returned.revision >= value.project.revision ? { ...value, project: structuredClone(returned) } : value));
      }
    } finally { pending.current = false; setBusy(false); }
  };
  return <main className="variant-zone-fixture">
    <style>{'html,body,#root{height:auto;min-height:100%;overflow:auto}.variant-zone-fixture{padding:16px;max-width:1040px;margin:auto}.variant-zone-fixture h1{font-size:18px}.variant-zone-fixture>p{font-size:12px}.variant-zone-fixture .variants-lyric-draft{width:100%;box-sizing:border-box}'}</style>
    <h1>Recorded Sampler zone creation</h1>
    <p>Actual lane and point creation forms, producers and saved-device disclosure. Controlled synthetic comparison DTOs and Node Core bridge; actual Main and opaque admission are checked separately. No native or media service.</p>
    <section className="variants-dialog">{mounted && project && variant && <><VariantAutomationLaneCreationDraft key={JSON.stringify(['lane', project.id, project.createdAt, variant.id, variant.createdAt])} project={project} variant={variant} review={review} disabled={busy} onSave={save} /><VariantAutomationPointCreationDraft key={JSON.stringify(['point', project.id, project.createdAt, variant.id, variant.createdAt])} project={project} variant={variant} review={review} disabled={busy} onSave={save} /></>}</section>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
