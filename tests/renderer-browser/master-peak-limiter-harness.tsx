import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { createProject, type AIMuseProject, type AsyncJob } from '@aimuse/core';
import { AudioExportOptionsPanel } from '../../src/renderer/AudioExportOptions';
import { RightSidebar, type RightTab } from '../../src/renderer/Sidebars';
import { useProjectInsertion } from '../../src/renderer/use-project-insertion';
import { useJobActions } from '../../src/renderer/use-job-actions';
import type { AudioExportOptions, ExportSelection } from '../../src/renderer/audio-export-options';
import type { ExportRequest } from '../../src/common/contracts';
import '../../src/renderer/styles.css';
type CommandModule = typeof import('../../src/renderer/use-project-export');
type Action = ReturnType<CommandModule['useProjectExport']>;
const commandModule = Object.values(import.meta.glob('../../src/renderer/use-project-export.ts', { eager: true }))[0] as CommandModule | undefined;
const actionModule = Object.values(import.meta.glob('../../src/renderer/MasterWavExport.tsx', { eager: true }))[0] as typeof import('../../src/renderer/MasterWavExport') | undefined;
const useCommand = commandModule?.useProjectExport ?? useMissingCommand;
function useMissingCommand(props: Parameters<CommandModule['useProjectExport']>[0]): Action { void props; return () => false; }
const MasterWavExport = actionModule?.MasterWavExport;
export type LimiterUiSeed = { project: AIMuseProject; jobs: AsyncJob[]; options?: AudioExportOptions; selection?: ExportSelection };
export type LimiterUiState = { project?: AIMuseProject; jobs: AsyncJob[]; openIds: string[]; menu: boolean; controls: boolean; right: boolean; options: AudioExportOptions; selection?: ExportSelection };
type Actions = { notify: { message: string; tone: string }[]; navigation: number; refresh: number; apply: number };
declare global {
  interface Window {
    __limiterUiSeed?: LimiterUiSeed;
    __limiterUiInvoke?: Action;
    __limiterUiReadJobs(): Promise<AsyncJob[]>;
    __limiterUiHarness: {
      get(): LimiterUiState & { actions: Actions; source: { command: boolean; action: boolean } };
      state(value: Partial<LimiterUiState>): void; mount(value: boolean): void;
      invoke(kind: ExportRequest['kind'], format?: ExportRequest['format'], settings?: ExportRequest['masterPeakLimiter']): boolean;
      saveInvoke(): void; invokeOld(): boolean;
    };
  }
}
type SidebarProps = ComponentProps<typeof RightSidebar>;
function Controls({ value, command, menu, closeMenu, setMenu, notify, showJobs }: {
  value: LimiterUiState; command: ReturnType<typeof useProjectInsertion>; menu: boolean; closeMenu(): void; setMenu(open: boolean): void;
  notify(message: string, tone: 'success' | 'warning'): void; showJobs(): void;
}) {
  const exportProject = useCommand({ project: value.project, options: value.options, selection: value.selection, command, closeMenu, notify, showJobs });
  useLayoutEffect(() => { window.__limiterUiInvoke = exportProject; return () => { if (window.__limiterUiInvoke === exportProject) window.__limiterUiInvoke = undefined; }; }, [exportProject]);
  const project = value.project;
  return <section className="limiter-fixture-controls" aria-label="Current export controls">
    <div className="limiter-fixture-menu-anchor"><button type="button" disabled={!project || command.busy} aria-busy={command.busy} onClick={() => setMenu(!menu)}>Export</button>
      {menu && project && <div className="export-menu popover" aria-label="Audio export menu">
        <AudioExportOptionsPanel project={project} options={value.options} selection={value.selection} onChange={options => window.__limiterUiHarness.state({ options })} />
        {MasterWavExport ? <MasterWavExport key={JSON.stringify([project.id, project.createdAt])} ownerKey={JSON.stringify([project.id, project.createdAt])} projectName={project.name} busy={command.busy} disabled={value.options.range === 'selection' && !(typeof value.selection?.startTick === 'number' && typeof value.selection?.endTick === 'number' && value.selection.endTick > value.selection.startTick)} onExport={settings => exportProject('master', 'wav', settings)} /> : <p>Optional master limiter control is absent in this Source.</p>}
        <button type="button" disabled={command.busy} onClick={() => exportProject('stems', 'wav')}>Stems</button>
        <button type="button" disabled={command.busy} onClick={() => exportProject('midi')}>MIDI</button>
        <button type="button" disabled={command.busy} onClick={() => exportProject('dawproject')}>DAWproject</button>
        <button type="button" disabled={command.busy} onClick={() => exportProject('sfx-batch', 'wav')}>SFX batch</button>
        <button type="button" disabled={command.busy} onClick={() => exportProject('pack')}>Portable pack</button>
      </div>}
    </div>
    {command.status && <p role="status" aria-label="Export request status">{command.status}</p>}
  </section>;
}
function Harness() {
  const [seed] = useState<LimiterUiSeed>(() => window.__limiterUiSeed ?? { project: createProject('song', 'Isolated master export'), jobs: [] });
  const [value, setValue] = useState<LimiterUiState>({ project: seed.project, jobs: seed.jobs, openIds: [seed.project.id], menu: false, controls: true, right: false, options: seed.options ?? { range: 'full', tailSeconds: 0 }, selection: seed.selection });
  const [mounted, setMounted] = useState(true), [tab, setTab] = useState<RightTab>('jobs');
  const [actions, setActions] = useState<Actions>({ notify: [], navigation: 0, refresh: 0, apply: 0 });
  const latest = useRef({ value, actions }), old = useRef<Action | undefined>(undefined);
  useLayoutEffect(() => { latest.current = { value, actions }; }, [value, actions]);
  const command = useProjectInsertion(value.project?.id, 'Export', value.openIds);
  const jobActions = useJobActions(value.jobs, async () => { setActions(previous => ({ ...previous, refresh: previous.refresh + 1 })); const jobs = await window.__limiterUiReadJobs(); setValue(value => ({ ...value, jobs })); return jobs; });
  useLayoutEffect(() => {
    window.__limiterUiHarness = {
      get: () => structuredClone({ ...latest.current.value, actions: latest.current.actions, source: { command: Boolean(commandModule), action: Boolean(actionModule) } }),
      state: next => setValue(value => ({ ...value, ...structuredClone(next) })), mount: setMounted,
      invoke: (...args) => window.__limiterUiInvoke?.(...args) ?? false,
      saveInvoke: () => { old.current = window.__limiterUiInvoke; },
      invokeOld: () => old.current?.('master', 'wav', { enabled: true, ceilingDbtp: -1 }) ?? false,
    };
  }, []);
  const project = value.project, notify = (message: string, tone: 'success' | 'warning') => { setActions(previous => ({ ...previous, notify: [...previous.notify, { message, tone }] })); };
  const sidebar: SidebarProps | undefined = project ? {
    project, projects: [{ id: project.id, name: project.name, kind: project.kind, dirty: project.dirty, revision: project.revision }], jobs: value.jobs,
    mcp: { running: false, connectionMode: 'stdio-bridge', sessions: [] }, tab, onTab: setTab, jobActions,
    onApply: async () => { setActions(previous => ({ ...previous, apply: previous.apply + 1 })); return true; }, notify: message => notify(message, 'warning'),
    projectNameEditing: {} as SidebarProps['projectNameEditing'], trackCommands: {} as SidebarProps['trackCommands'], deviceCommands: {} as SidebarProps['deviceCommands'], cueCommands: {} as SidebarProps['cueCommands'],
    markerInsertion: {} as SidebarProps['markerInsertion'], sectionInsertion: {} as SidebarProps['sectionInsertion'], agentStop: { busy: false, status: '' } as SidebarProps['agentStop'],
    onCheckpoint: () => undefined, checkpointPending: false, checkpointRestorePending: false, onRestoreCheckpoint: () => undefined, onStopAgents: () => undefined, onConnectAgent: () => undefined, onBrowseDevices: () => undefined,
  } : undefined;
  return <main className="limiter-fixture">
    <style>{'.limiter-fixture{padding:16px;min-height:1000px}.limiter-fixture h1{font-size:18px}.limiter-fixture-menu-anchor{position:relative;width:min(286px,calc(100vw - 32px));min-height:45px}.limiter-fixture .right-sidebar{position:relative;display:flex;flex-direction:column;width:318px;max-width:calc(100vw - 32px);height:760px;max-height:760px;overflow:auto;border:1px solid #444;margin-top:18px}.limiter-fixture .sidebar-content{overflow:visible;flex:0 0 auto}.limiter-fixture .export-menu{left:0;right:auto;width:286px;max-width:calc(100vw - 32px)}.limiter-fixture-controls{position:relative;z-index:20;min-height:50px}.limiter-fixture .retained-report-body{max-width:100%}'}</style>
    <h1>Master export limiter</h1><p>Actual option/shared export command, Jobs and profile history. Headless component wrapper; native dialog/window/acoustic acceptance is separate.</p>
    {mounted && <>
      {value.controls && <Controls value={value} command={command} menu={value.menu} setMenu={menu => setValue(value => ({ ...value, menu }))} closeMenu={() => setValue(value => ({ ...value, menu: false }))} notify={notify} showJobs={() => { setActions(previous => ({ ...previous, navigation: previous.navigation + 1 })); setTab('jobs'); setValue(value => ({ ...value, right: true })); }} />}
      <button type="button" onClick={() => { setTab('jobs'); setValue(value => ({ ...value, right: true })); }}>Show export Jobs</button>
      {value.right && sidebar && <RightSidebar {...sidebar} />}
    </>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
