import { join } from 'node:path';
import { GrooveTemplateLibrary } from './groove-template-library';
import { ExportReportLibrary } from './export-report-library';
import { TrackBounceManager } from './track-bounce';
import { ActiveVariantRenderManager } from './active-variant-render';
import type { EngineStatus } from '../common/contracts';
import { AudioEngineController } from './audio-engine';
import { AuthorityManager } from './authority-manager';
import { readAuthorityPolicyFile } from './authority-policy-file';
import { ExportManager } from './export-manager';
import { RecoveryJournal } from './journal';
import { MediaManager } from './media-manager';
import { PluginManager } from './plugin-manager';
import { ProjectService } from './project-service';
import { TransactionTraceStore } from './trace-store';

export interface StudioOptions { hasLaunchPolicy?: boolean; outputFolder?: string; createDefault?: boolean; userDataPath: string; appVersion: string; nativeAudioBinary?: string; pluginScannerBinary?: string; playbackRenderWorker?: string; authorityPolicyPath?: string; mode: 'headless' | 'interactive' }

/** Project, rendering and job lifetime shared by the CLI and desktop. */
export class StudioRuntime {
  readonly authority: AuthorityManager; readonly audio: AudioEngineController; readonly projects: ProjectService; readonly media: MediaManager; readonly plugins: PluginManager; readonly exports: ExportManager;
  readonly grooveTemplates: GrooveTemplateLibrary;
  readonly exportReports: ExportReportLibrary;
  readonly activeVariantRenders: ActiveVariantRenderManager;
  readonly trackBounces: TrackBounceManager;
  private compactTimer?: NodeJS.Timeout;
  protected started = false;
  private uiAttached = false;

  constructor(protected readonly options: StudioOptions) {
    this.grooveTemplates = new GrooveTemplateLibrary(options.userDataPath);
    const data = options.userDataPath;
    this.authority = new AuthorityManager();
    this.audio = new AudioEngineController(options.nativeAudioBinary, options.appVersion, join(data, 'managed', 'playback'), options.playbackRenderWorker);
    this.projects = new ProjectService({ isUiAttached: () => this.uiAttached, appVersion: options.appVersion, checkpointRoot: join(data, 'managed', 'checkpoints'), journal: new RecoveryJournal(join(data, 'recovery')), trace: new TransactionTraceStore(join(data, 'traces')), audio: this.audio });
    this.media = new MediaManager(join(data, 'managed'), this.projects, this.authority);
    this.plugins = new PluginManager(join(data, 'plugins', 'catalog.json'), options.pluginScannerBinary, this.projects, this.authority);
    this.activeVariantRenders = new ActiveVariantRenderManager({ root: join(data, 'managed', 'variant-renders'), projects: this.projects, render: (project, destination) => this.audio.render(project, destination) });
    this.trackBounces = new TrackBounceManager({ root: join(data, 'managed', 'track-bounces'), projects: this.projects, render: (project, destination, sourceId, endTick) => this.audio.render(project, destination, 0, endTick, [sourceId], { stem: true }) });
    this.exports = new ExportManager(this.projects, this.audio, this.authority);
    this.exportReports = new ExportReportLibrary(data, jobId => this.exports.captureSettledExportReport(jobId));
  }

  commandOptions() {
    return { cacheRoot: join(this.options.userDataPath, 'managed'), projects: this.projects, audio: this.audio,
      authority: this.authority, media: this.media, plugins: this.plugins, exports: this.exports };
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    if (this.options.authorityPolicyPath) {
      const raw = await readAuthorityPolicyFile(this.options.authorityPolicyPath);
      const installed = await this.authority.install(raw);
      if (!installed.installed) throw new Error(`Authority policy was rejected: ${installed.reason}`);
    }

    if (this.options.outputFolder) {
      const { userDataPath, outputFolder, authorityPolicyPath, hasLaunchPolicy } = this.options;
      if (authorityPolicyPath || hasLaunchPolicy) await this.authority.setPolicyExportFolder(userDataPath, outputFolder);
      else this.authority.setExportFolder(userDataPath, outputFolder);
    }
    await this.audio.start();
    await this.projects.initialize({ createDefault: this.options.createDefault });
    this.activeVariantRenders.resume();
    this.trackBounces.resume();
    await this.plugins.initialize();
    this.compactTimer = setInterval(() => void this.projects.compactRecovery(), 60_000);
    this.compactTimer.unref();
  }

  protected async stopServices(): Promise<void> {
    this.started = false;
    if (this.compactTimer) clearInterval(this.compactTimer);
    this.compactTimer = undefined;
    await this.trackBounces.stop();
    await this.activeVariantRenders.stop();
    this.projects.cancelPendingApprovals();
  }

  // A CLI process never saves over an open project as a side effect of exit.
  async stop(): Promise<void> {
    if (!this.started) return;
    try { await this.stopServices(); }
    finally { await this.audio.stop(); }
  }

  setUiAttached(attached: boolean): void { this.uiAttached = attached; }
  status(): EngineStatus { return { running: this.started, uiAttached: this.uiAttached, startsAtLogin: false, startAtLoginSupported: process.platform === 'win32', mode: this.uiAttached ? 'interactive' : 'headless', audio: this.audio.status() }; }
}
