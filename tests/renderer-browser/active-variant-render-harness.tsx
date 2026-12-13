import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject, AsyncJob } from '@aimuse/core';
import { VariantsDialog } from '../../src/renderer/VariantsDialog';
import { LeftBrowser, RightSidebar, type RightTab } from '../../src/renderer/Sidebars';
import { useJobActions } from '../../src/renderer/use-job-actions';
import '../../src/renderer/styles.css';
export type RenderUiState = { project: AIMuseProject; jobs: AsyncJob[] };
export type RenderUiSeed = RenderUiState & { ownUndefinedSnapshotIds?: string[] };
export type RenderUiHarness = {
  get(): RenderUiState & { open: boolean; mounted: boolean; mode: string; openProjectIds: string[]; actions: Record<string, number> };
  state(value: RenderUiState): void; project(value: AIMuseProject): void; jobs(value: AsyncJob[]): void;
  open(value: boolean): void; mount(value: boolean): void; mode(value: 'variants' | 'data'): void; openProjects(value: string[]): void;
};
declare global { interface Window {
  __renderUiSeed: RenderUiSeed; __renderUiHarness: RenderUiHarness;
  __renderUiGetState(): Promise<RenderUiState>;
} }
type RightProps = ComponentProps<typeof RightSidebar>;
type LeftProps = ComponentProps<typeof LeftBrowser>;
function Harness() {
  const [project, setProject] = useState(window.__renderUiSeed.project), [jobs, setJobs] = useState(window.__renderUiSeed.jobs);
  const [open, setOpen] = useState(true), [mounted, setMounted] = useState(true), [mode, setMode] = useState<'variants' | 'data'>('variants');
  const [tab, setTab] = useState<RightTab>('jobs'), [openProjectIds, setOpenProjects] = useState([project.id]);
  const actions = useRef<Record<string, number>>({ refresh: 0, dismiss: 0, apply: 0, place: 0, import: 0, renderMain: 0, notify: 0 });
  const latest = useRef({ project, jobs, open, mounted, mode, openProjectIds });
  useLayoutEffect(() => { latest.current = { project, jobs, open, mounted, mode, openProjectIds }; }, [project, jobs, open, mounted, mode, openProjectIds]);
  const refresh = async () => { actions.current.refresh++; const value = await window.__renderUiGetState(); setProject(value.project); setJobs(value.jobs); };
  const jobActions = useJobActions(jobs, refresh);
  useLayoutEffect(() => { window.__renderUiHarness = {
    get: () => structuredClone({ ...latest.current, actions: actions.current }),
    state: value => { setProject(structuredClone(value.project)); setJobs(structuredClone(value.jobs)); },
    project: value => setProject(structuredClone(value)), jobs: value => setJobs(structuredClone(value)),
    open: setOpen, mount: setMounted, mode: setMode, openProjects: setOpenProjects,
  }; }, []);
  const right: RightProps = {
    project, projects: [{ id: project.id, name: project.name, kind: project.kind, dirty: project.dirty, revision: project.revision }], jobs,
    mcp: { running: false, connectionMode: 'stdio-bridge', sessions: [] }, tab, onTab: setTab, jobActions,
    onApply: async () => { actions.current.apply++; return true; }, notify: () => { actions.current.notify++; },
    projectNameEditing: {} as RightProps['projectNameEditing'], trackCommands: {} as RightProps['trackCommands'], deviceCommands: {} as RightProps['deviceCommands'], cueCommands: {} as RightProps['cueCommands'],
    markerInsertion: {} as RightProps['markerInsertion'], sectionInsertion: {} as RightProps['sectionInsertion'], agentStop: { busy: false, status: '' } as RightProps['agentStop'],
    onCheckpoint: () => undefined, checkpointPending: false, checkpointRestorePending: false, onRestoreCheckpoint: () => undefined, onStopAgents: () => undefined, onConnectAgent: () => undefined, onBrowseDevices: () => undefined,
  };
  const left: LeftProps = {
    project, jobs, plugins: [], tab: 'media', onTab: () => undefined, onImport: () => { actions.current.import++; }, importingMedia: false,
    mediaRender: { busy: false, status: '', awaitingObservation: false } as LeftProps['mediaRender'],
    onRenderMedia: () => { actions.current.renderMain++; }, onShowRenderJobs: () => setTab('jobs'), onRefreshRenderStatus: () => undefined,
    onPlaceAsset: () => { actions.current.place++; }, placingMedia: false, audioPlacementStatus: '', placementHint: 'Existing explicit placement action',
    onAddDevice: () => undefined, creatingDevices: false, deviceCreationStatus: '', onScanPlugins: () => undefined,
    onApply: async () => { actions.current.apply++; return true; }, onCreateSfx: () => undefined, creatingSfx: false, sfxCreationStatus: '', notify: () => { actions.current.notify++; },
  };
  return <main className="render-ui-fixture">
    <style>{'html,body,#root{height:auto;min-height:100%;overflow:auto}.render-ui-fixture{padding:16px;max-width:1000px;margin:auto}.render-ui-panels{display:flex;flex-wrap:wrap;align-items:flex-start;gap:16px}.render-ui-panels>.left-browser,.render-ui-panels>.right-sidebar{height:auto;max-height:none;position:static;flex:0 1 318px;max-width:360px;min-width:0}.render-ui-panels .browser-content,.render-ui-panels .right-content{height:auto;max-height:none;overflow:visible}'}</style>
    <h1>Compared proposal render</h1>
    <p>Actual Variants dialog, Jobs and Media components with an isolated service/producer. Native graph and browser Audio are controlled inert fixtures. Document-flow sidebar layout is separate from native acceptance.</p>
    <button type="button" onClick={() => { setMode('variants'); setOpen(true); }}>Open variants</button>
    <button type="button" onClick={() => { setOpen(false); setMode('data'); }}>Show Jobs and Media</button>
    <button type="button" onClick={() => void refresh()}>Refresh fixture workspace</button>
    {mounted && mode === 'variants' && <VariantsDialog project={project} open={open} openProjectIds={openProjectIds} refresh={refresh}
      onDismiss={() => { actions.current.dismiss++; setOpen(false); }} />}
    {mounted && mode === 'data' && <div className="render-ui-panels"><LeftBrowser {...left} /><RightSidebar {...right} /></div>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
