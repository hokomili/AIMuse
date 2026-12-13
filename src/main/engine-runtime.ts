import { join } from 'node:path';
import type { Actor } from '@aimuse/core';
import { CliSession } from './cli';
import { startLiveCli } from './live-cli';
import { StudioCommands } from './studio-commands';
import { McpHost } from './mcp-host';
import { createEphemeralMcpToken } from './mcp-ephemeral-authority';
import { clearMcpRuntimeState, publishMcpRuntimeState, type McpRuntimeState } from './mcp-runtime-state';
import { projectOutput } from './project-output';
import { StudioRuntime, type StudioOptions } from './studio-runtime';

export interface EngineRuntimeOptions extends StudioOptions { projectRoot?: string; profileId: string; liveCli?: boolean; disableMcp?: boolean }
const ENGINE_ACTOR: Actor = { id: 'system-engine', kind: 'system', name: 'AIMuse Engine', color: '#64748b' };

export class EngineRuntime extends StudioRuntime {
  readonly studio: StudioCommands;
  readonly mcp: McpHost;
  private liveCli?: Awaited<ReturnType<typeof startLiveCli>>;
  private mcpRuntimeState?: McpRuntimeState;

  constructor(private readonly desktop: EngineRuntimeOptions) {
    super(desktop);
    const services = this.commandOptions();
    this.studio = new StudioCommands(services);
    this.mcp = new McpHost({ ...services, appVersion: desktop.appVersion, profileId: desktop.profileId,
      portSettingsPath: join(desktop.userDataPath, 'mcp-port.json') }, this.studio);
  }

  override async start(): Promise<void> {
    if (this.started) return;
    if (!this.desktop.outputFolder && !this.desktop.authorityPolicyPath && !this.desktop.hasLaunchPolicy) {
      const profile = this.desktop.userDataPath;
      this.authority.setExportFolder(profile, await projectOutput(profile, this.desktop.projectRoot));
    }
    await super.start();
    if (this.desktop.liveCli) {
      try {
        this.liveCli = await startLiveCli(this.options.userDataPath, () => CliSession.live(this, this.studio), this.authority.exportFolder);
      } catch (error) {
        if (this.desktop.disableMcp && this.options.mode === 'headless') { await super.stop(); throw error; }
        process.stderr.write('AIMuse live CLI unavailable: ' + String(error) + '\n');
      }
    }
    const availability = { connectionMode: 'stdio-bridge' as const, liveCli: Boolean(this.liveCli) };
    if (this.desktop.disableMcp) {
      this.projects.setMcpInfo({ ...availability, running: false, message: 'MCP disabled at startup.' });
      return;
    }
    let runtimeState: McpRuntimeState | undefined;
    try {
      const token = createEphemeralMcpToken();
      const info = await this.mcp.start(token);
      runtimeState = {
        version: 1, transport: 'streamable-http', authorityLifetime: 'engine', pid: process.pid,
        instanceId: info.instanceId, profileId: info.profileId, url: info.url, token, startedAt: new Date().toISOString(),
      };
      this.mcpRuntimeState = await publishMcpRuntimeState(this.options.userDataPath, runtimeState);
      this.projects.setMcpInfo({ ...availability, running: true, message: 'Ready for configured external agents.' });
    } catch (error) {
      if (runtimeState) await clearMcpRuntimeState(this.options.userDataPath, runtimeState).catch(() => undefined);
      await this.mcp.stop().catch(() => undefined);
      this.mcpRuntimeState = undefined;
      this.projects.setMcpInfo({ ...availability, running: false, message: error instanceof Error ? error.message : String(error) });
    }
  }

  override async stop(): Promise<void> {
    if (!this.started) return;
    this.studio.cancelQueuedMutations();
    await this.liveCli?.close().catch(() => process.stderr.write('AIMuse live CLI cleanup failed.\n'));
    this.liveCli = undefined;
    await this.stopServices();
    for (const project of this.projects.getProjects()) {
      if (project.projectPath && project.dirty) await this.projects.save(project.id, undefined, ENGINE_ACTOR).catch(() => undefined);
    }
    const runtimeState = this.mcpRuntimeState;
    this.mcpRuntimeState = undefined;
    if (runtimeState) await clearMcpRuntimeState(this.options.userDataPath, runtimeState).catch(() => undefined);
    await this.mcp.stop();
    this.studio.clearPending();
    this.projects.setMcpInfo({ running: false, connectionMode: 'stdio-bridge' });
    await this.audio.stop();
  }
}
