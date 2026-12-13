import { useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AIMuseProject, ProjectTransaction } from '@aimuse/core';
import { DeviceCard } from '../../src/renderer/Sidebars';
import { AutomationEditor } from '../../src/renderer/AutomationEditor';
import { useProjectEntityCommands } from '../../src/renderer/use-project-entity-commands';
import type { UiEditOptions } from '../../src/renderer/editor-helpers';
import '../../src/renderer/styles.css';

export interface ZoneGainSeed { projects: AIMuseProject[]; projectId: string; deviceId: string }
export interface ZoneGainState extends ZoneGainSeed { mounted: boolean; applyCalls: number; notifications: string[]; externalPending: boolean }
export interface ZoneGainHarness {
  get(): ZoneGainState;
  publish(project: AIMuseProject): void;
  select(projectId: string, deviceId: string): void;
  mount(value: boolean): void;
  holdExternal(): void;
  releaseExternal(): void;
}
declare global {
  interface Window {
    __zoneGainSeed: ZoneGainSeed;
    __zoneGainHarness: ZoneGainHarness;
    __zoneGainBridge(value: { edit: ProjectTransaction; options?: UiEditOptions }): Promise<{ accepted: boolean; project?: AIMuseProject }>;
    __zoneGainKeys: number;
    __zoneGainUnexpected: string[];
    __zoneGainWaveforms: { projectId: string; assetId: string }[];
    __zoneGainIds: number;
  }
}
function Harness() {
  const [projects, setProjects] = useState(window.__zoneGainSeed.projects), [projectId, setProjectId] = useState(window.__zoneGainSeed.projectId), [deviceId, setDeviceId] = useState(window.__zoneGainSeed.deviceId), [mounted, setMounted] = useState(true);
  const project = projects.find(p => p.id === projectId), device = project?.devices[deviceId];
  const commands = useProjectEntityCommands(project?.id, Object.keys(project?.devices ?? {}), 'Device', projects.map(p => p.id));
  const cues = useProjectEntityCommands(project?.id, Object.keys(project?.assets ?? {}), 'Source cue', projects.map(p => p.id));
  const actions = useRef({ applyCalls: 0, notifications: [] as string[], externalPending: false }), external = useRef<((value: boolean) => void) | undefined>(undefined);
  const latest = useRef({ projects, projectId, deviceId, mounted });
  useLayoutEffect(() => { latest.current = { projects, projectId, deviceId, mounted }; }, [projects, projectId, deviceId, mounted]);
  const apply = async (edit: ProjectTransaction, options?: UiEditOptions) => {
    actions.current.applyCalls++;
    const birth = latest.current.projects.find(p => p.id === edit.projectId)?.createdAt;
    const response = await window.__zoneGainBridge({ edit: structuredClone(edit), options });
    if (response.project) {
      const returned = response.project;
      // Explicit controlled adapter ownership; actual Workspace/Main/IPC is not mounted.
      setProjects(previous => previous.map(p => p.id === returned.id && p.createdAt === birth && returned.createdAt === birth && returned.revision >= p.revision ? structuredClone(returned) : p));
    }
    return response.accepted;
  };
  useLayoutEffect(() => {
    window.__zoneGainHarness = {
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
    };
  }, [project, commands, deviceId, projectId]);
  return <main className="zone-gain-fixture">
    <style>{'html,body,#root{height:auto;min-height:100%;overflow:auto}.zone-gain-fixture{padding:16px;max-width:1000px;margin:auto}.zone-gain-fixture h1{font-size:18px;margin:0 0 8px}.zone-gain-fixture>p{font-size:12px}.zone-gain-card{width:318px;max-width:100%}.zone-gain-card .device-card{width:100%;margin:0}.zone-gain-dock{margin-top:20px;width:100%;min-width:0;padding:8px;border:1px solid #394252;border-radius:8px}'}</style>
    <h1>Sampler zone level automation</h1>
    <p>Actual DeviceCard, SamplerKeyZones, AutomationEditor and shared command hooks. Controlled Node Core delivery; base waveform returns a labelled unavailable response, with no source file or native service.</p>
    {mounted && project && device && <>
      <div className="zone-gain-card"><DeviceCard key={JSON.stringify([project.id, project.createdAt, device.id, device.createdAt])} project={project} device={device} onApply={apply} commands={commands} cueCommands={cues} notify={message => { actions.current.notifications.push(message); }} /></div>
      <div className="zone-gain-dock"><AutomationEditor project={project} onApply={apply} notify={message => { actions.current.notifications.push(message); }} /></div>
    </>}
  </main>;
}
window.addEventListener('keydown', event => { if (event.key === ' ' || event.key === 'Enter') window.__zoneGainKeys++; });
createRoot(document.getElementById('root')!).render(<Harness />);
