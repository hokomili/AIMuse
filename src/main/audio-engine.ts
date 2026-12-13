import { EventEmitter } from 'node:events';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface, type Interface as ReadLineInterface } from 'node:readline';
import { Worker } from 'node:worker_threads';
import { createId, samplesToTicks, ticksToSamples, type AIMuseProject, type Id, type TransportState } from '@aimuse/core';
import type { AudioHostEvent, AudioHostRequest, AudioHostResponse } from '../common/audio-protocol';
import { audioServiceArguments, validateNativePlaybackModeReport, type AudioPlaybackMode, type EffectiveAudioPlaybackMode } from './audio-playback-mode';
import { nativeAudioBackendLabel, nativeAudioDriverLabel, type NativeAudioDriver } from './platform';
import { settleAudioChildShutdown } from './audio-child-lifecycle';
import { unavailableMidiDiscovery, validateNativeMidiDiscovery, type MidiDiscoveryStatus } from './midi-discovery';
import { settleAudioPreviewWork } from './audio-preview-lifecycle';
import { captureNativeCallbackTelemetry, reconcileNativeAudioTelemetry } from './audio-telemetry';
import type { AudioCallbackTelemetry } from '../common/audio-callback-telemetry';
import { UnsupportedAudioRenderError } from './audio-render-error';
import { RENDER_CACHE_VERSION, renderProjectToWav, type ProjectRenderResult } from './project-renderer';
import type { MixAnalysis } from '../common/mix-analysis';

import { playbackCacheFileName, playbackCacheKey } from './playback-cache-key';
const PLAYBACK_CACHE_VERSION = `${RENDER_CACHE_VERSION}-metronome-v1`;

export interface AudioEngineStatus { mode: 'native' | 'fallback'; connected: boolean; driver: NativeAudioDriver; requestedPlaybackMode: AudioPlaybackMode; effectivePlaybackMode: EffectiveAudioPlaybackMode; midiDiscovery: MidiDiscoveryStatus; message?: string; callbackTelemetry?: AudioCallbackTelemetry }
interface NativeHello { protocolVersion: number; serviceVersion: string; driver: NativeAudioDriver; requestedPlaybackMode?: unknown; effectivePlaybackMode?: unknown; realtimeBackendReady: boolean; features: string[]; sampleRate?: number; latencySamples?: number; midiDiscovery?: unknown; diagnostic?: string }
interface PendingRequest { resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout }
interface PlaybackPreview { key: string; path: string; durationSamples: number; sampleRate: number }

export class AudioEngineController extends EventEmitter {
  private project?: AIMuseProject;
  private projectLifetime = {};
  private transportIntent = {};
  private positionIntent = {};
  private loopIntent = {};
  private transportTelemetryIntent = {};
  private projectTransition?: object;
  private projectCommitDone?: Promise<void>;
  private preparedProject?: AIMuseProject;
  private timer?: NodeJS.Timeout;
  private playStartedAt = 0;
  private playStartedTick = 0;
  private state: TransportState = { status: 'stopped', tick: 0, sample: 0, loopEnabled: false, loopStartTick: 0, loopEndTick: 15_360, metronomeEnabled: true, cpuLoad: 0, xruns: 0, latencySamples: 256, graphRevision: 0 };
  private statusValue: Omit<AudioEngineStatus, 'callbackTelemetry'>;
  private callbackTelemetryObservation?: { child: ChildProcessWithoutNullStreams; value: AudioCallbackTelemetry };
  private native?: ChildProcessWithoutNullStreams;
  private nativeLines?: ReadLineInterface;
  private nativeStopping = false;
  private pending = new Map<Id, PendingRequest>();
  private nativeDiagnostic = '';
  private previews = new Map<Id, PlaybackPreview>();
  private previewBuilds = new Map<string, Promise<PlaybackPreview>>();
  private previewRefreshTimer?: NodeJS.Timeout;
  private previewRefreshTask?: Promise<void>;
  private previewRefreshRequested?: AIMuseProject;
  private previewRefreshIntent?: object;
  private previewRefreshRunning = false;
  private nativePreviewKey?: string;
  private nativePreviewProjectId?: Id;
  private renderWorkerAvailable?: boolean;
  private readonly playbackCacheRoot: string;
  private mixAnalysis?: Promise<MixAnalysis>;
  private analysisStopping = false;

  constructor(private readonly nativeBinary?: string, private readonly appVersion = 'development', playbackCacheRoot?: string, private readonly renderWorkerPath?: string, private readonly requestedPlaybackMode: AudioPlaybackMode = 'shared') {
    super();
    this.playbackCacheRoot = playbackCacheRoot ?? join(tmpdir(), 'aimuse-playback', `${process.pid}-${createId('engine')}`);
    this.statusValue = {
      mode: 'fallback', connected: true, driver: 'offline',
      requestedPlaybackMode: this.requestedPlaybackMode, effectivePlaybackMode: 'unavailable',
      midiDiscovery: unavailableMidiDiscovery(),
      message: `Native service is not built; requested ${nativeAudioBackendLabel()} ${this.requestedPlaybackMode} output is unavailable, while deterministic offline rendering and transport remain active.`,
    };
  }

  async start(): Promise<void> {
    this.analysisStopping = false;
    if (!this.nativeBinary || !isAbsolute(this.nativeBinary) || !(await access(this.nativeBinary).then(() => true, () => false))) return;
    this.nativeStopping = false;
    this.callbackTelemetryObservation = undefined;
    const child = spawn(this.nativeBinary, audioServiceArguments(this.requestedPlaybackMode), { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.native = child;
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
    this.nativeLines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    this.nativeLines.on('line', (line) => this.handleNativeLine(line));
    child.stderr.on('data', (chunk: string) => { this.nativeDiagnostic = `${this.nativeDiagnostic}${chunk}`.slice(-8_000); });
    child.once('error', (error) => this.degradeNative(`Native audio service failed to start: ${error.message}`));
    child.once('exit', (code, signal) => {
      if (this.native === child) this.native = undefined;
      if (!this.nativeStopping) this.degradeNative(`Native audio service exited (${signal ?? code ?? 'unknown'}). ${this.nativeDiagnostic.trim()}`.trim());
    });
    try {
      const hello = await this.nativeCall<NativeHello>('hello', { appVersion: this.appVersion }, 4_000);
      if (hello.protocolVersion !== 1) throw new Error(`Unsupported native protocol ${hello.protocolVersion}.`);
      const playbackMode = validateNativePlaybackModeReport(this.requestedPlaybackMode, hello);
      this.statusValue = {
        mode: 'native', connected: true, driver: hello.realtimeBackendReady ? hello.driver : 'offline',
        ...playbackMode,
        midiDiscovery: validateNativeMidiDiscovery(hello.midiDiscovery),
        message: hello.realtimeBackendReady
          ? `Native ${nativeAudioDriverLabel(hello.driver)} ${playbackMode.effectivePlaybackMode} output ${hello.serviceVersion} connected at ${hello.sampleRate ?? 48_000} Hz.`
          : `Native DSP service ${hello.serviceVersion} connected; requested ${nativeAudioBackendLabel()} ${playbackMode.requestedPlaybackMode} output is unavailable: ${hello.diagnostic ?? 'the service did not provide a diagnostic.'}`,
      };
      if (hello.latencySamples !== undefined) this.state.latencySamples = hello.latencySamples;
    } catch (error) {
      child.kill();
      this.degradeNative(error instanceof Error ? error.message : String(error));
    }
  }

  async stop(): Promise<void> {
    this.analysisStopping = true;
    this.nativeStopping = true;
    const hadCallbackTelemetry = this.callbackTelemetryObservation !== undefined;
    this.callbackTelemetryObservation = undefined;
    if (hadCallbackTelemetry) this.publishCallbackTelemetryStatus();
    if (this.timer) clearInterval(this.timer);
    if (this.previewRefreshTimer) clearTimeout(this.previewRefreshTimer);
    this.timer = undefined;
    this.previewRefreshTimer = undefined;
    this.previewRefreshRequested = undefined;
    this.previewRefreshIntent = undefined;
    await settleAudioPreviewWork(this.previewRefreshTask, this.previewBuilds.values());
    await this.mixAnalysis?.catch(() => undefined);
    const child = this.native;
    if (child) {
      await settleAudioChildShutdown(
        child,
        () => this.nativeCall('shutdown', {}, 1_500),
        () => { child.kill(); },
        1_500,
      );
    }
    this.nativeLines?.close(); this.nativeLines = undefined; this.native = undefined;
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error('Native audio service stopped.')); }
    this.pending.clear(); this.preparedProject = undefined; this.state.status = 'stopped'; this.emit('transport', this.snapshot());
    this.previews.clear(); this.previewBuilds.clear(); this.nativePreviewKey = undefined; this.nativePreviewProjectId = undefined;
    this.previewRefreshTask = undefined;
  }
  status(): AudioEngineStatus {
    const status: AudioEngineStatus = { ...this.statusValue };
    delete status.callbackTelemetry;
    const observed = this.callbackTelemetryObservation, child = this.native;
    if (observed && child && observed.child === child && child.exitCode === null && !child.killed && !this.nativeStopping && status.mode === 'native' && status.connected && status.driver !== 'offline') status.callbackTelemetry = { ...observed.value };
    return status;
  }

  private publishCallbackTelemetryStatus(): void {
    // Observation delivery cannot reject an already acknowledged transport command.
    try { this.emit('status', this.status()); } catch { /* Explicit status reads remain available. */ }
  }
  snapshot(): TransportState { return structuredClone(this.state); }

  async prepareProject(project: AIMuseProject): Promise<{ graphRevision: number }> {
    for (const device of Object.values(project.devices)) {
      if (device.format !== 'builtin' && !device.pluginId) throw new Error(`Plug-in device ${device.name} has no stable ID.`);
      for (const parameter of Object.values(device.parameters)) if (!Number.isFinite(parameter.value) || parameter.value < parameter.min || parameter.value > parameter.max) throw new Error(`Device parameter ${parameter.name} is invalid.`);
    }
    if (this.native) {
      const prepared = await this.nativeCall<{ graphRevision: number; prepared: boolean }>('prepare-project', { projectId: project.id, revision: project.revision, project }, 15_000);
      if (!prepared.prepared || prepared.graphRevision !== project.revision) throw new Error(`Native graph acknowledgement mismatch: expected ${project.revision}, received ${prepared.graphRevision}.`);
    }
    this.preparedProject = structuredClone(project); return { graphRevision: project.revision };
  }

  async commitPreparedProject(project: AIMuseProject = this.preparedProject!): Promise<{ graphRevision: number }> {
    if (!project || !this.preparedProject || project.id !== this.preparedProject.id || project.revision !== this.preparedProject.revision) throw new Error('No matching prepared audio graph is available to commit.');
    const sameProject = this.project?.id === project.id;
    const transition = sameProject ? undefined : {};
    let finishCommit!: () => void;
    const commitDone = new Promise<void>(resolve => { finishCommit = resolve; });
    this.projectCommitDone = commitDone;
    if (transition) { this.projectTransition = transition; this.transportIntent = {}; this.retireTransportControls(); }
    try {
      if (sameProject && (this.state.status === 'playing' || this.state.status === 'recording')) this.updateClock();
      if (this.native) {
        try { await this.nativeCall<{ graphRevision: number; committed: boolean }>('commit-project', { projectId: project.id, revision: project.revision }, 3_000); }
        catch (error) { this.degradeNative(`Native graph commit failed: ${error instanceof Error ? error.message : String(error)}`); }
      }
      this.project = structuredClone(project); this.preparedProject = undefined; this.state.projectId = project.id; this.state.graphRevision = project.revision; this.state.metronomeEnabled = project.settings.metronomeEnabled;
      if (!sameProject) {
        this.transportIntent = {};
        this.retireTransportControls();
        this.state.status = 'stopped'; this.state.tick = 0; this.state.sample = 0;
        this.nativePreviewKey = undefined; this.nativePreviewProjectId = undefined;
      } else {
        this.state.sample = ticksToSamples(project, this.state.tick);
        if (this.state.status === 'playing' || this.state.status === 'recording') { this.playStartedTick = this.state.tick; this.playStartedAt = performance.now(); }
      }
      this.schedulePreviewRefresh(project);
      return { graphRevision: project.revision };
    } finally {
      finishCommit();
      if (this.projectCommitDone === commitDone) this.projectCommitDone = undefined;
      if (transition && this.projectTransition === transition) this.projectTransition = undefined;
    }
  }

  async abortPreparedProject(project?: AIMuseProject): Promise<void> {
    const candidate = project ?? this.preparedProject; if (!candidate) return;
    if (this.native) await this.nativeCall('abort-project', { projectId: candidate.id, revision: candidate.revision }, 2_000).catch(() => undefined);
    if (this.preparedProject?.id === candidate.id && this.preparedProject.revision === candidate.revision) this.preparedProject = undefined;
  }

  async synchronizeProject(project: AIMuseProject): Promise<{ graphRevision: number }> { await this.prepareProject(project); return this.commitPreparedProject(project); }

  /** Retire the last committed owner while keeping the engine available for new projects. */
  async clearProject(): Promise<void> {
    this.projectLifetime = {};
    this.project = undefined; this.preparedProject = undefined;
    this.state.projectId = undefined; this.state.graphRevision = 0;
    this.previewRefreshRequested = undefined;
    this.previewRefreshIntent = undefined;
    if (this.previewRefreshTimer) clearTimeout(this.previewRefreshTimer);
    this.previewRefreshTimer = undefined;
    this.nativePreviewKey = undefined; this.nativePreviewProjectId = undefined;
    await this.transport('stop');
  }

  private assertProjectLifetime(lifetime: object): void {
    if (this.projectLifetime !== lifetime) throw new Error('The project was closed while audio work was pending.');
  }

  private transportSuperseded(intent?: object): boolean { return Boolean(intent && this.transportIntent !== intent); }
  private retireTransportControls(): void { this.positionIntent = {}; this.loopIntent = {}; this.transportTelemetryIntent = {}; }

  async transport(action: 'play' | 'record' | 'pause' | 'stop' | 'seek' | 'loop', options: { tick?: number; loopEnabled?: boolean; loopStartTick?: number; loopEndTick?: number } = {}): Promise<TransportState> {
    if (!['play', 'record', 'pause', 'stop', 'seek', 'loop'].includes(action)) throw new Error('Unknown transport action.');
    if (!options || typeof options !== 'object') throw new Error('Transport options must be an object.');
    for (const value of [options.tick, options.loopStartTick, options.loopEndTick]) if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new Error('Transport ticks must be nonnegative safe integers.');
    if (options.loopEnabled !== undefined && typeof options.loopEnabled !== 'boolean') throw new Error('Loop enabled must be boolean.');
    const loopStartTick = action === 'loop' ? options.loopStartTick ?? this.state.loopStartTick : this.state.loopStartTick;
    const loopEndTick = Math.max(loopStartTick + 1, action === 'loop' ? options.loopEndTick ?? this.state.loopEndTick : this.state.loopEndTick);
    if (!Number.isSafeInteger(loopEndTick)) throw new Error('Loop range exceeds the supported tick range.');
    const loopEnabled = action === 'loop' ? options.loopEnabled ?? this.state.loopEnabled : this.state.loopEnabled;
    const lifetime = this.projectLifetime;
    if ((action === 'play' || action === 'record') && !this.project) throw new Error('No committed project is available for playback.');
    if ((action === 'play' || action === 'record') && this.projectTransition) throw new Error('Playback cannot start while the playback project is changing. Try again after it finishes.');
    const intent = ['play', 'record', 'pause', 'stop'].includes(action) ? (this.transportIntent = {}) : undefined;
    const positionIntent = ['seek', 'pause', 'stop'].includes(action) ? (this.positionIntent = {}) : this.positionIntent;
    const loopIntent = action === 'loop' ? (this.loopIntent = {}) : this.loopIntent;
    const telemetryIntent = this.transportTelemetryIntent = {};
    const superseded = () => this.transportSuperseded(intent) || (action === 'seek' && this.positionIntent !== positionIntent) || (action === 'loop' && this.loopIntent !== loopIntent);
    if (action === 'pause' && (this.state.status === 'playing' || this.state.status === 'recording')) this.updateClock();
    if (action === 'pause') this.state.status = 'paused';
    if (action === 'stop') { this.state.status = 'stopped'; this.state.tick = 0; this.state.sample = 0; }
    // Later native commands must carry admitted controls even while their reply is pending.
    if (action === 'seek') {
      this.state.tick = options.tick ?? 0; this.state.sample = this.project ? ticksToSamples(this.project, this.state.tick) : 0;
      if (this.state.status === 'playing' || this.state.status === 'recording') { this.playStartedTick = this.state.tick; this.playStartedAt = performance.now(); }
    }
    if (action === 'loop') { this.state.loopStartTick = loopStartTick; this.state.loopEndTick = loopEndTick; this.state.loopEnabled = loopEnabled; }
    if ((action === 'play' || action === 'record') && this.native && this.statusValue.driver !== 'offline') {
      for (let attempt = 0; attempt < 3; attempt++) {
        let preparedKey: string | undefined;
        try {
          preparedKey = await this.ensureNativePlayback(intent);
          this.assertProjectLifetime(lifetime);
          if (superseded()) return this.snapshot();
          if (this.projectCommitDone) await this.projectCommitDone;
        }
        catch (error) { this.assertProjectLifetime(lifetime); if (superseded()) return this.snapshot(); throw error; }
        this.assertProjectLifetime(lifetime);
        if (superseded()) return this.snapshot();
        if (!preparedKey || !this.native || this.status().driver === 'offline' || preparedKey === this.previewKey(this.project!)) break;
        if (attempt === 2) throw new Error('The project kept changing while playback was preparing. Try again after the edits finish.');
      }
    }
    this.assertProjectLifetime(lifetime);
    if (superseded()) return this.snapshot();
    const tick = action === 'seek' ? options.tick ?? 0 : this.state.tick;
    let nativeState: (Pick<TransportState, 'sample'> & { cpuLoad?: unknown; xruns?: unknown }) | undefined;
    let telemetryChild: ChildProcessWithoutNullStreams | undefined;
    if (this.native && this.statusValue.driver !== 'offline') {
      const dispatchLoopStartTick = action === 'loop' ? loopStartTick : this.state.loopStartTick;
      const dispatchLoopEndTick = action === 'loop' ? loopEndTick : this.state.loopEndTick;
      const dispatchLoopEnabled = action === 'loop' ? loopEnabled : this.state.loopEnabled;
      this.transportTelemetryIntent = telemetryIntent;
      telemetryChild = this.native;
      try {
        const response = this.nativeCall<Pick<TransportState, 'sample'> & { cpuLoad?: unknown; xruns?: unknown }>('transport', {
          action, projectId: this.project?.id, tick,
          sample: this.project ? ticksToSamples(this.project, tick) : 0,
          loopEnabled: dispatchLoopEnabled, loopStartTick: dispatchLoopStartTick, loopEndTick: dispatchLoopEndTick,
          loopStartSample: this.project ? ticksToSamples(this.project, dispatchLoopStartTick) : 0,
          loopEndSample: this.project ? ticksToSamples(this.project, dispatchLoopEndTick) : 1,
        }, 3_000);
        if (action === 'pause' || action === 'stop') this.emit('transport', this.snapshot());
        const receivedState = await response;
        this.assertProjectLifetime(lifetime);
        if (superseded()) return this.snapshot();
        if (action === 'pause' && this.positionIntent === positionIntent && this.project && (typeof receivedState?.sample !== 'number' || !Number.isFinite(receivedState.sample))) {
          throw new Error('Native Pause acknowledgement did not contain a finite sample position.');
        }
        nativeState = receivedState;
      } catch (error) {
        this.assertProjectLifetime(lifetime);
        if (superseded()) return this.snapshot();
        const message = error instanceof Error ? error.message : String(error);
        this.degradeNative(message);
        if (action === 'play' || action === 'record') throw new Error(`Real-time playback failed: ${message}`);
      }
    }
    this.assertProjectLifetime(lifetime);
    if (superseded()) return this.snapshot();
    if (nativeState && this.transportTelemetryIntent === telemetryIntent) {
      const telemetry = reconcileNativeAudioTelemetry(this.state, nativeState);
      this.state.cpuLoad = telemetry.cpuLoad; this.state.xruns = telemetry.xruns;
      const reported = captureNativeCallbackTelemetry(nativeState);
      if (reported && telemetryChild && telemetryChild === this.native && !this.nativeStopping) {
        this.callbackTelemetryObservation = { child: telemetryChild, value: reported };
        this.publishCallbackTelemetryStatus();
      }
    }
    if (action === 'play') { this.state.status = 'playing'; this.playStartedAt = performance.now(); this.playStartedTick = this.state.tick; this.ensureTimer(); }
    if (action === 'record') { this.state.status = 'recording'; this.playStartedAt = performance.now(); this.playStartedTick = this.state.tick; this.ensureTimer(); }
    if (action === 'pause') { this.state.status = 'paused'; if (this.positionIntent === positionIntent && nativeState && this.project) { this.state.sample = Math.max(0, Math.round(nativeState.sample)); this.state.tick = samplesToTicks(this.project, this.state.sample); } }
    if (action === 'stop') { this.state.status = 'stopped'; if (this.positionIntent === positionIntent) { this.state.tick = 0; this.state.sample = 0; } }
    this.emit('transport', this.snapshot()); return this.snapshot();
  }

  private previewKey(project: AIMuseProject): string { return playbackCacheKey(project, PLAYBACK_CACHE_VERSION); }

  private async ensureNativePlayback(intent = this.transportIntent): Promise<string | undefined> {
    const lifetime = this.projectLifetime;
    if (this.transportSuperseded(intent)) return;
    if (this.projectCommitDone) await this.projectCommitDone;
    this.assertProjectLifetime(lifetime);
    if (this.transportSuperseded(intent)) return;
    const project = this.project;
    if (!project) throw new Error('No committed project is available for playback.');
    const key = this.previewKey(project);
    if (this.nativePreviewProjectId === project.id && this.nativePreviewKey === key) return key;
    let preview: PlaybackPreview;
    try { preview = await this.ensurePreviewBuilt(project); }
    catch (error) {
      this.assertProjectLifetime(lifetime);
      if (this.transportSuperseded(intent)) return;
      if (this.projectCommitDone) await this.projectCommitDone;
      this.assertProjectLifetime(lifetime);
      if (this.transportSuperseded(intent)) return;
      if (this.project && this.previewKey(this.project) !== key) return key;
      throw error;
    }
    this.assertProjectLifetime(lifetime);
    if (this.transportSuperseded(intent)) return;
    if (this.projectCommitDone) await this.projectCommitDone;
    this.assertProjectLifetime(lifetime);
    if (this.transportSuperseded(intent)) return;
    if (this.project && this.previewKey(this.project) !== key) return key;
    if (preview.key !== key) throw new Error('Rendered playback preview did not match its source project revision.');
    await this.installPreview(project, preview, this.nativePreviewProjectId === project.id, intent);
    return key;
  }

  private previewMatchesCurrentProject(project: AIMuseProject, preview: PlaybackPreview): boolean {
    const current = this.project;
    return Boolean(current && current.id === project.id && current.revision === project.revision && this.previewKey(current) === preview.key);
  }

  private async installPreview(project: AIMuseProject, preview: PlaybackPreview, preserveTransport: boolean, intent?: object): Promise<void> {
    const lifetime = this.projectLifetime;
    if (this.transportSuperseded(intent)) return;
    if (this.projectCommitDone) await this.projectCommitDone;
    this.assertProjectLifetime(lifetime);
    if (this.transportSuperseded(intent) || !this.previewMatchesCurrentProject(project, preview)) return;
    let loaded: { loaded: boolean; graphRevision: number; sampleRate: number };
    try { loaded = await this.nativeCall<typeof loaded>('load-playback', {
      projectId: project.id, revision: project.revision, previewPath: preview.path, preserveTransport,
    }, 30_000); }
    catch (error) {
      this.assertProjectLifetime(lifetime);
      if (this.transportSuperseded(intent)) return;
      if (this.projectCommitDone) await this.projectCommitDone;
      this.assertProjectLifetime(lifetime);
      if (this.transportSuperseded(intent) || !this.previewMatchesCurrentProject(project, preview)) return;
      throw error;
    }
    this.assertProjectLifetime(lifetime);
    if (this.transportSuperseded(intent)) return;
    if (this.projectCommitDone) await this.projectCommitDone;
    this.assertProjectLifetime(lifetime);
    if (this.transportSuperseded(intent) || !this.previewMatchesCurrentProject(project, preview)) return;
    if (!loaded.loaded || loaded.graphRevision !== project.revision || loaded.sampleRate !== project.settings.sampleRate) throw new Error('Native playback preview acknowledgement did not match the committed project.');
    this.nativePreviewKey = preview.key; this.nativePreviewProjectId = project.id;
  }

  private schedulePreviewRefresh(project: AIMuseProject, intent = this.transportIntent): void {
    if (this.nativeStopping || !this.native || this.statusValue.driver === 'offline') return;
    this.previewRefreshRequested = structuredClone(project);
    this.previewRefreshIntent = intent;
    if (this.previewRefreshRunning) return;
    if (this.previewRefreshTimer) clearTimeout(this.previewRefreshTimer);
    this.previewRefreshTimer = setTimeout(() => {
      this.previewRefreshTimer = undefined;
      const task = this.drainPreviewRefresh();
      this.previewRefreshTask = task;
      const clearTask = () => { if (this.previewRefreshTask === task) this.previewRefreshTask = undefined; };
      void task.then(clearTask, clearTask);
    }, 75);
    this.previewRefreshTimer.unref();
  }

  private async drainPreviewRefresh(): Promise<void> {
    if (this.nativeStopping || this.previewRefreshRunning) return;
    const project = this.previewRefreshRequested;
    if (!project) return;
    const lifetime = this.projectLifetime;
    const intent = this.previewRefreshIntent ?? this.transportIntent;
    this.previewRefreshRequested = undefined;
    this.previewRefreshIntent = undefined;
    this.previewRefreshRunning = true;
    const isCurrent = (owner = intent) => this.projectLifetime === lifetime && !this.nativeStopping && !this.transportSuperseded(owner) && this.project && this.previewKey(this.project) === this.previewKey(project);
    let rendering = true;
    try {
      const preview = await this.ensurePreviewBuilt(project);
      rendering = false;
      if (isCurrent() && this.project && this.previewKey(this.project) === preview.key && this.native && this.statusValue.driver !== 'offline') {
        await this.installPreview(project, preview, this.nativePreviewProjectId === project.id, intent);
      }
    } catch (error) {
      if (!isCurrent()) return;
      let message = `Playback preview failed: ${error instanceof Error ? error.message : String(error)}`;
      if (this.state.status === 'playing' || this.state.status === 'recording') {
        const pause = this.transport('pause');
        const pauseIntent = this.transportIntent;
        try { await pause; }
        catch (cause) { if (!isCurrent(pauseIntent)) return; throw cause; }
        if (!isCurrent(pauseIntent)) return;
        message = `Playback paused because ${rendering ? 'the current revision could not render' : 'the current preview failed'}: ${error instanceof Error ? error.message : String(error)}`;
      }
      this.nativePreviewKey = undefined;
      this.statusValue = { ...this.statusValue, message };
      this.emit('status', this.status());
    } finally {
      this.previewRefreshRunning = false;
      if (!this.nativeStopping && this.previewRefreshRequested) this.schedulePreviewRefresh(this.previewRefreshRequested, this.previewRefreshIntent);
    }
  }

  private async ensurePreviewBuilt(project: AIMuseProject): Promise<PlaybackPreview> {
    const key = this.previewKey(project);
    const existing = this.previews.get(project.id);
    if (existing?.key === key && await access(existing.path).then(() => true, () => false)) return existing;
    const building = this.previewBuilds.get(key);
    if (building) return building;
    const promise = this.buildPlaybackPreview(project);
    this.previewBuilds.set(key, promise);
    try { return await promise; }
    finally { if (this.previewBuilds.get(key) === promise) this.previewBuilds.delete(key); }
  }

  private async buildPlaybackPreview(project: AIMuseProject): Promise<PlaybackPreview> {
    const key = this.previewKey(project);
    const path = join(this.playbackCacheRoot, playbackCacheFileName(project, PLAYBACK_CACHE_VERSION));
    const endTick = Math.max(
      project.settings.ppq * 4 * 16,
      ...Object.values(project.clips).map((clip) => clip.startTick + clip.durationTicks),
      ...Object.values(project.sfxDeliverables).map((deliverable) => deliverable.endTick),
    ) + project.settings.ppq * 4 * 4;
    let rendered: ProjectRenderResult;
    if (await access(path).then(() => true, () => false)) rendered = { destination: path, durationSamples: ticksToSamples(project, endTick), warnings: [] };
    else rendered = await this.render(project, path, 0, endTick, undefined, { playbackMetronome: true });
    const previous = this.previews.get(project.id);
    const preview = { key, path, durationSamples: rendered.durationSamples, sampleRate: project.settings.sampleRate };
    this.previews.set(project.id, preview);
    if (previous && previous.path !== path) await rm(previous.path, { force: true }).catch(() => undefined);
    return preview;
  }

  private nativeCall<T = unknown>(method: AudioHostRequest['method'], params: unknown, timeoutMs: number): Promise<T> {
    const child = this.native;
    if (!child || child.killed || child.exitCode !== null) return Promise.reject(new Error('Native audio service is unavailable.'));
    const id = createId('audio-request');
    const request = { version: 1, id, method, params } as AudioHostRequest;
    return new Promise<T>((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Native ${method} request timed out after ${timeoutMs} ms.`));
      }, timeoutMs);
      timer.unref();
      this.pending.set(id, { resolve: (value) => resolvePromise(value as T), reject, timer });
      child.stdin.write(`${JSON.stringify(request)}\n`, 'utf8', (error) => {
        if (!error) return;
        const pending = this.pending.get(id); if (!pending) return;
        this.pending.delete(id); clearTimeout(pending.timer); pending.reject(error);
      });
    });
  }

  private handleNativeLine(line: string): void {
    if (line.length > 8_000_000) { this.degradeNative('Native audio service emitted an oversized protocol message.'); return; }
    let message: AudioHostResponse | AudioHostEvent;
    try { message = JSON.parse(line) as AudioHostResponse | AudioHostEvent; }
    catch { this.degradeNative('Native audio service emitted malformed JSON.'); return; }
    if ('event' in message) {
      if (message.event === 'transport') this.emit('transport', message.state);
      else if (message.event === 'meter') this.emit('meter', message);
      else if (message.event === 'xrun') { this.state.xruns = message.count; }
      else if (message.event === 'plugin-crash') this.emit('plugin-crash', message);
      return;
    }
    const pending = this.pending.get(message.id); if (!pending) return;
    this.pending.delete(message.id); clearTimeout(pending.timer);
    if (message.ok) pending.resolve(message.result);
    else pending.reject(new Error(`${message.error?.code ?? 'native-error'}: ${message.error?.message ?? 'Native request failed.'}`));
  }

  private degradeNative(message: string): void {
    this.callbackTelemetryObservation = undefined;
    const child = this.native;
    this.nativeLines?.close(); this.nativeLines = undefined;
    this.native = undefined;
    if (child && child.exitCode === null && !child.killed) child.kill();
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(new Error(message)); }
    this.pending.clear();
    this.statusValue = {
      mode: 'fallback', connected: true, driver: 'offline',
      requestedPlaybackMode: this.requestedPlaybackMode, effectivePlaybackMode: 'unavailable',
      midiDiscovery: unavailableMidiDiscovery(),
      message: `${message} Deterministic offline rendering remains available.`,
    };
    this.nativePreviewKey = undefined;
    this.emit('status', this.status());
  }

  private ensureTimer(): void { if (this.timer) return; this.timer = setInterval(() => { if (this.state.status === 'playing' || this.state.status === 'recording') { this.updateClock(); this.emit('transport', this.snapshot()); } }, 50); this.timer.unref(); }

  private updateClock(): void {
    if (!this.project || (this.state.status !== 'playing' && this.state.status !== 'recording')) return;
    const now = performance.now(); const sampleRate = this.project.settings.sampleRate;
    const elapsedSamples = Math.round((now - this.playStartedAt) / 1000 * sampleRate);
    const startSamples = ticksToSamples(this.project, this.playStartedTick); let targetSamples = startSamples + elapsedSamples;
    const loopEndSample = ticksToSamples(this.project, this.state.loopEndTick);
    if (this.state.loopEnabled && targetSamples >= loopEndSample) {
      const loopStartSample = ticksToSamples(this.project, this.state.loopStartTick);
      const loopSamples = Math.max(1, loopEndSample - loopStartSample);
      targetSamples = loopStartSample + (targetSamples - loopEndSample) % loopSamples;
      this.playStartedTick = this.state.loopStartTick;
      this.playStartedAt = now - (targetSamples - loopStartSample) / sampleRate * 1000;
    }
    else if (this.previews.get(this.project.id)?.key === this.previewKey(this.project) && targetSamples >= this.previews.get(this.project.id)!.durationSamples) { const preview = this.previews.get(this.project.id)!; this.state.sample = preview.durationSamples; this.state.tick = samplesToTicks(this.project, this.state.sample); this.state.status = 'paused'; return; }
    this.state.tick = samplesToTicks(this.project, targetSamples);
    this.state.sample = targetSamples;
  }

  async render(project: AIMuseProject, destination: string, startTick = 0, endTick?: number, trackIds?: Id[], options: { stem?: boolean; skipMasterFader?: boolean; analysisOnly?: boolean; inlinePreview?: boolean; playbackMetronome?: boolean } = {}): Promise<ProjectRenderResult> {
    const request = { project, destination, startTick, endTick, trackIds, ...options };
    if (await this.hasRenderWorker()) return this.renderInWorker(request);
    return renderProjectToWav(request);
  }

  async analyzeMix(project: AIMuseProject): Promise<MixAnalysis> {
    if (this.analysisStopping) throw new Error('The audio engine is stopping.');
    if (this.mixAnalysis) throw new Error('Mix analysis is already running. Wait for it to finish before measuring again.');
    const task = this.render(structuredClone(project), '', 0, undefined, undefined, { analysisOnly: true }).then(result => {
      if (!result.analysis) throw new Error('The renderer did not return mix measurements.');
      return result.analysis;
    });
    this.mixAnalysis = task;
    try { return await task; }
    finally { if (this.mixAnalysis === task) this.mixAnalysis = undefined; }
  }

  private async hasRenderWorker(): Promise<boolean> {
    if (this.renderWorkerAvailable !== undefined) return this.renderWorkerAvailable;
    this.renderWorkerAvailable = Boolean(this.renderWorkerPath && isAbsolute(this.renderWorkerPath) && await access(this.renderWorkerPath).then(() => true, () => false));
    return this.renderWorkerAvailable;
  }

  private renderInWorker(request: Parameters<typeof renderProjectToWav>[0]): Promise<ProjectRenderResult> {
    return new Promise<ProjectRenderResult>((resolvePromise, reject) => {
      const worker = new Worker(this.renderWorkerPath!, { workerData: request });
      let settled = false;
      const finish = (callback: () => void) => { if (settled) return; settled = true; callback(); void worker.terminate(); };
      worker.once('message', (message: { ok: boolean; result?: ProjectRenderResult; error?: string; errorCode?: string }) => {
        if (message.ok && message.result) finish(() => resolvePromise(message.result!));
        else finish(() => reject(message.errorCode === 'unsupported-audio-render' ? new UnsupportedAudioRenderError(message.error ?? 'Unsupported audio processing.') : new Error(message.error ?? 'Playback render worker failed.')));
      });
      worker.once('error', (error) => finish(() => reject(error)));
      worker.once('exit', (code) => { if (code !== 0) finish(() => reject(new Error(`Playback render worker exited with code ${code}.`))); });
    });
  }
}
