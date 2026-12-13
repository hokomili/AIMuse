import { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import { DeviceCard } from '../../src/renderer/Sidebars';
import { useProjectEntityCommands } from '../../src/renderer/use-project-entity-commands';
import type { UiEditOptions } from '../../src/renderer/editor-helpers';
import '../../src/renderer/styles.css';

export interface CopyEditorSeed { projects: AIMuseProject[]; projectId: string; deviceId: string }
export interface CopyEditorState { projects: AIMuseProject[]; projectId: string; deviceId: string; mounted: boolean; applyCalls: number; notifications: string[]; externalPending: boolean; }
export interface CopyEditorHarness {
  get(): CopyEditorState;
  publish(project: AIMuseProject): void;
  select(projectId: string, deviceId: string): void;
  mount(value: boolean): void;
  holdExternal(): void;
  releaseExternal(): void;
  ownUndefined(): void;
  rawDescriptorChange(): void;
}
declare global {
  interface Window {
    __effectCopySeed: CopyEditorSeed;
    __effectCopyHarness: CopyEditorHarness;
    __effectCopyBridge(value: { edit: ProjectTransaction; options?: UiEditOptions }): Promise<{ accepted: boolean; project?: AIMuseProject }>;
    __effectCopyTransportKeys: number;
    __effectCopyUnexpected: string[];
  }
}
function Harness() {
  const [projects, setProjects] = useState(window.__effectCopySeed.projects), [projectId, setProjectId] = useState(window.__effectCopySeed.projectId), [deviceId, setDeviceId] = useState(window.__effectCopySeed.deviceId), [mounted, setMounted] = useState(true);
  const project = projects.find(p => p.id === projectId), device = project?.devices[deviceId];
  const commands = useProjectEntityCommands(project?.id, Object.keys(project?.devices ?? {}), 'Device', projects.map(p => p.id));
  const cues = useProjectEntityCommands(project?.id, Object.keys(project?.assets ?? {}), 'Source cue', projects.map(p => p.id));
  const actions = useRef({ applyCalls: 0, notifications: [] as string[], externalPending: false }), external = useRef<((value: boolean) => void) | undefined>(undefined);
  const latest = useRef({ projects, projectId, deviceId, mounted });
  useLayoutEffect(() => { latest.current = { projects, projectId, deviceId, mounted }; }, [projects, projectId, deviceId, mounted]);
  const apply = async (edit: ProjectTransaction, options?: UiEditOptions) => {
    actions.current.applyCalls++;
    const birth = latest.current.projects.find(p => p.id === edit.projectId)?.createdAt;
    const response = await window.__effectCopyBridge({ edit: structuredClone(edit), options });
    if (response.project) {
      const returned = response.project;
      // Labelled adapter ownership, not actual Workspace/Main/IPC integration.
      setProjects(previous => previous.map(p => p.id === returned.id && p.createdAt === birth && returned.createdAt === birth && returned.revision >= p.revision ? structuredClone(returned) : p));
    }
    return response.accepted;
  };
  useLayoutEffect(() => {
    window.__effectCopyHarness = {
      get: () => structuredClone({ ...latest.current, ...actions.current }),
      publish: value => setProjects(previous => previous.map(p => p.id === value.id ? structuredClone(value) : p)),
      select: (id, source) => { setProjectId(id); setDeviceId(source); },
      mount: setMounted,
      holdExternal: () => {
        if (!project || actions.current.externalPending) return;
        actions.current.externalPending = true;
        void commands.submit(deviceId, () => new Promise<boolean>(resolve => { external.current = resolve; })).finally(() => { actions.current.externalPending = false; external.current = undefined; });
      },
      releaseExternal: () => external.current?.(true),
      ownUndefined: () => setProjects(previous => previous.map(p => {
        if (p.id !== projectId) return p;
        const next = structuredClone(p); next.devices[deviceId].presetName = undefined; return next;
      })),
      rawDescriptorChange: () => setProjects(previous => previous.map(p => {
        if (p.id !== projectId) return p;
        const next = structuredClone(p); next.devices[deviceId].parameters.gain.value -= 1; return next;
      })),
    };
  }, [project, commands, deviceId, projectId]);
  return <main className="effect-copy-fixture">
    <style>{'html,body,#root{height:auto;min-height:100%;overflow:auto}.effect-copy-fixture{padding:16px;max-width:760px;margin:auto}.effect-copy-fixture h1{font-size:18px;margin:0 0 8px}.effect-copy-fixture>p{font-size:12px}.effect-copy-card{width:318px;max-width:100%}.effect-copy-card .device-card{width:100%;margin:0}'}</style>
    <h1>Static effect settings copy</h1>
    <p>Actual DeviceCard, copy review, ModalDialog and shared command hooks. Controlled Node Core delivery; no Main, IPC, native or audio service.</p>
    {mounted && project && device && <div className="effect-copy-card">
      <DeviceCard key={project.id + ':' + device.id} project={project} device={device} onApply={apply} commands={commands} cueCommands={cues} notify={message => { actions.current.notifications.push(message); }} />
    </div>}
  </main>;
}
window.addEventListener('keydown', event => { if (event.key === ' ') window.__effectCopyTransportKeys++; });
createRoot(document.getElementById('root')!).render(<Harness />);
