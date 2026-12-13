import { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject } from '@aimuse/core';
import { VariantsDialog } from '../../src/renderer/VariantsDialog';
import '../../src/renderer/styles.css';
export type InspectionSeed = { project: AIMuseProject };
export type InspectionHarnessState = { project: AIMuseProject; open: boolean; mounted: boolean; openProjectIds: string[]; refreshes: number; dismissals: number };
declare global { interface Window {
  __retainedInspectionSeed: InspectionSeed;
  __retainedInspectionHarness: { get(): InspectionHarnessState; project(value: AIMuseProject): void; open(value: boolean): void; mount(value: boolean): void; openProjects(ids: string[]): void };
  __retainedInspectionGetProject(): Promise<AIMuseProject>;
} }
function Harness() {
  const [project, setProject] = useState(window.__retainedInspectionSeed.project), [open, setOpen] = useState(true), [mounted, setMounted] = useState(true), [openProjectIds, setOpenProjects] = useState([project.id]);
  const effects = useRef({ refreshes: 0, dismissals: 0 }), latest = useRef({ project, open, mounted, openProjectIds });
  useLayoutEffect(() => { latest.current = { project, open, mounted, openProjectIds }; }, [project, open, mounted, openProjectIds]);
  useLayoutEffect(() => { window.__retainedInspectionHarness = {
    get: () => structuredClone({ ...latest.current, ...effects.current }), project: value => setProject(structuredClone(value)), open: setOpen, mount: setMounted, openProjects: setOpenProjects,
  }; }, []);
  return <main><button type="button" onClick={() => setOpen(true)}>Open variants</button>{mounted && <VariantsDialog project={project} open={open} openProjectIds={openProjectIds}
    refresh={async () => { effects.current.refreshes++; setProject(await window.__retainedInspectionGetProject()); }}
    onDismiss={() => { effects.current.dismissals++; setOpen(false); }} />}</main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
