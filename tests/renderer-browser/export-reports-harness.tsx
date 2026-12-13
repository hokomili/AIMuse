import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { createProject, type AIMuseProject, type AsyncJob } from '@aimuse/core';
import { RightSidebar, type RightTab } from '../../src/renderer/Sidebars';
import { useJobActions } from '../../src/renderer/use-job-actions';
import type { AgentPresence } from '../../src/common/contracts';
import '../../src/renderer/styles.css';

export type ExportReportsSeed = { project: AIMuseProject; jobs: AsyncJob[]; sessions: AgentPresence[] };
export type ExportReportsHarnessState = { project: AIMuseProject; jobs: AsyncJob[]; actions: { cancel: string[]; resolve: { id: string; decision: string }[]; apply: number; refresh: number; notify: string[] }; tab: RightTab; visible: boolean };
declare global {
  interface Window {
    __exportReportsSeed?: ExportReportsSeed;
    __exportReportsHarness: { get(): ExportReportsHarnessState; jobs(value: AsyncJob[]): void; project(value: AIMuseProject): void; mount(value: boolean): void; tab(value: RightTab): void };
  }
}
type Props = ComponentProps<typeof RightSidebar>;
function Harness() {
  const [seed] = useState<ExportReportsSeed>(() => window.__exportReportsSeed ?? { project: createProject('song', 'Isolated report fixture'), jobs: [], sessions: [] });
  const [project, setProject] = useState(seed.project), [jobs, setJobs] = useState(seed.jobs), [tab, setTab] = useState<RightTab>('jobs'), [visible, setVisible] = useState(true);
  const actions = useRef<ExportReportsHarnessState['actions']>({ cancel: [], resolve: [], apply: 0, refresh: 0, notify: [] }), latest = useRef({ project, jobs, tab, visible });
  useLayoutEffect(() => { latest.current = { project, jobs, tab, visible }; }, [project, jobs, tab, visible]);
  const jobActions = useJobActions(jobs, async () => { actions.current.refresh++; return latest.current.jobs; });
  useLayoutEffect(() => {
    window.__exportReportsHarness = {
      get: () => structuredClone({ ...latest.current, actions: actions.current }),
      jobs: value => setJobs(structuredClone(value)), project: value => setProject(structuredClone(value)), mount: setVisible, tab: setTab,
    };
    window.aimuse.cancelJob = async id => {
      actions.current.cancel.push(id); const job = latest.current.jobs.find(value => value.id === id); if (!job) return undefined;
      const next = { ...job, status: 'cancelled' as const, cancellable: false, message: 'Controlled live job cancellation' }; setJobs(value => value.map(item => item.id === id ? next : item)); return next;
    };
    window.aimuse.resolveJob = async (id, decision) => {
      actions.current.resolve.push({ id, decision }); const job = latest.current.jobs.find(value => value.id === id); if (!job) return undefined;
      const next = { ...job, status: decision === 'deny' ? 'cancelled' as const : 'queued' as const, approval: undefined, message: 'Controlled live approval action' }; setJobs(value => value.map(item => item.id === id ? next : item)); return next;
    };
  }, []);
  const props: Props = {
    project, projects: [{ id: project.id, name: project.name, kind: project.kind, dirty: project.dirty, revision: project.revision }], jobs,
    mcp: { running: false, connectionMode: 'stdio-bridge', sessions: seed.sessions }, tab, onTab: setTab, jobActions,
    onApply: async () => { actions.current.apply++; return true; }, notify: value => { actions.current.notify.push(value); },
    projectNameEditing: {} as Props['projectNameEditing'], trackCommands: {} as Props['trackCommands'], deviceCommands: {} as Props['deviceCommands'], cueCommands: {} as Props['cueCommands'],
    markerInsertion: {} as Props['markerInsertion'], sectionInsertion: {} as Props['sectionInsertion'], agentStop: { busy: false, status: '' } as Props['agentStop'],
    onCheckpoint: () => undefined, checkpointPending: false, checkpointRestorePending: false, onRestoreCheckpoint: () => undefined, onStopAgents: () => undefined, onConnectAgent: () => undefined, onBrowseDevices: () => undefined,
  };
  return <main className="export-report-fixture"><h1>Export report history</h1><p>Actual Jobs sidebar and job-action hook with isolated profile-store binding. Inactive Inspector/Structure callbacks are inert; native/profile/IPC acceptance is separate.</p>{visible && <RightSidebar {...props} />}</main>;
}
createRoot(document.getElementById('root')!).render(<Harness />);
