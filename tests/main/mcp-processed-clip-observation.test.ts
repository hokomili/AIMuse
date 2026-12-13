import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import {
  createId, createTrack, entityBase, HUMAN_ACTOR, nowIso,
  type Actor, type AudioClip, type MediaAsset, type ProjectTransaction,
} from '@aimuse/core';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { ExportManager } from '../../src/main/export-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { McpHost } from '../../src/main/mcp-host';
import { MediaManager } from '../../src/main/media-manager';
import { PluginManager } from '../../src/main/plugin-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';
import type { ProcessedAudioWaveform, ProcessedAudioWaveformRequest } from '../../src/common/audio-waveform';
import * as Reads from '../../src/main/read-wav-bytes';

interface RpcResultMessage {
  jsonrpc: '2.0';
  id?: string | number;
  result?: unknown;
  error?: { code: number; message: string };
}

interface ToolCallResult {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
}

interface AdmissionClient {
  initialization: Record<string, unknown>;
  rpc<T>(method: string, params: Record<string, unknown>): Promise<T>;
  callTool<T>(name: string, args: Record<string, unknown>): Promise<T>;
  close(): Promise<void>;
}

describe('headless MCP processed clip waveform observation', () => {
  let root: string;
  let audio: AudioEngineController;
  let projects: ProjectService;
  let authority: AuthorityManager;
  let media: MediaManager;
  let host: McpHost;
  const clients: AdmissionClient[] = [];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-clip-observation-'));
    audio = new AudioEngineController();
    projects = new ProjectService({
      appVersion: 'test', checkpointRoot: join(root, 'checkpoints'),
      journal: new RecoveryJournal(join(root, 'recovery')),
      trace: new TransactionTraceStore(join(root, 'traces')), audio,
    });
    authority = new AuthorityManager();
    media = new MediaManager(join(root, 'managed'), projects, authority);
    const plugins = new PluginManager(join(root, 'plugins.json'), undefined, projects, authority);
    const exports = new ExportManager(projects, audio, authority);
    host = new McpHost({
      appVersion: 'test', profileId: 'F'.repeat(64), portSettingsPath: join(root, 'mcp-port.json'),
      cacheRoot: join(root, 'managed'), projects, audio, authority, media, plugins, exports,
    });
    await projects.initialize();
    await plugins.initialize();
  });

  afterEach(async () => {
    await Promise.allSettled(clients.splice(0).map((client) => client.close()));
    await host.stop();
    await audio.stop();
    await rm(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  async function createClient(url: string, token: string, name: string): Promise<AdmissionClient> {
    let requestId = 0;
    const request = async (body: unknown, sessionId?: string): Promise<{ response: Response; message?: RpcResultMessage }> => {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
        },
        body: JSON.stringify(body),
      });
      const text = await response.text();
      if (!text) return { response };
      if (!response.headers.get('content-type')?.includes('text/event-stream')) return { response, message: JSON.parse(text) as RpcResultMessage };
      const messages = text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => JSON.parse(line.slice(5).trim()) as RpcResultMessage);
      return { response, message: messages.at(-1) };
    };

    const initialized = await request({
      jsonrpc: '2.0', id: ++requestId, method: 'initialize',
      params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name, version: '1' } },
    });
    expect(initialized.response.status).toBe(200);
    expect(initialized.message?.error).toBeUndefined();
    const sessionId = initialized.response.headers.get('mcp-session-id');
    expect(sessionId).toBeTruthy();
    await request({ jsonrpc: '2.0', method: 'notifications/initialized' }, sessionId!);

    const rpc = async <T>(method: string, params: Record<string, unknown>): Promise<T> => {
      const result = await request({ jsonrpc: '2.0', id: ++requestId, method, params }, sessionId!);
      expect(result.response.status).toBe(200);
      expect(result.message?.error).toBeUndefined();
      return result.message?.result as T;
    };
    const client: AdmissionClient = {
      initialization: initialized.message?.result as Record<string, unknown>,
      rpc,
      callTool: async <T>(toolName: string, args: Record<string, unknown>): Promise<T> => {
        const result = await rpc<ToolCallResult>('tools/call', { name: toolName, arguments: args });
        expect(result.isError).not.toBe(true);
        expect(result.content).toHaveLength(1);
        expect(result.content[0]).toMatchObject({ type: 'text', text: expect.any(String) });
        return JSON.parse(result.content[0].text!) as T;
      },
      close: async () => {
        await fetch(url, { method: 'DELETE', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'mcp-session-id': sessionId! } });
      },
    };
    clients.push(client);
    return client;
  }


  type Observation = ProcessedAudioWaveform & { scope: 'clip-before-track-processing' };
  async function setup() {
    const project = projects.getActiveProject()!;
    const samples = new Float32Array(24000).fill(1); samples.fill(0.25, 0, 6000); samples.fill(0.5, 6000, 12000);
    const bytes = encodeFloat32Wav([samples, Float32Array.from(samples, value => -value)], 48000, false);
    const path = join(root, 'clip-source.wav'); await writeFile(path, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Clip source.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: 48000, channels: 2, durationSamples: 24000 };
    const track = createTrack('audio', 'Clip observation track', '#14b8a6'); track.gainDb = -30; track.routing.outputTrackId = Object.values(project.tracks).find(value => value.kind === 'master')!.id;
    const clip: AudioClip = { ...entityBase('clip'), kind: 'audio', name: 'Observed clip', trackId: track.id, color: track.color, assetId: asset.id, startTick: 240, durationTicks: 960, sourceStartSample: 0, sourceDurationSamples: 24000, gainDb: 20 * Math.log10(0.5), muted: false, reverse: false, transposeSemitones: 0, stretchMode: 'repitch', fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, warpMarkers: [] };
    const edit = async (operations: ProjectTransaction['operations']) => expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Observation fixture peer', createdAt: nowIso(), operations, checkpointPolicy: 'none' }, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    await edit([{ kind: 'track.add', track, index: 0 }, { kind: 'asset.add', asset }, { kind: 'clip.add', clip }]);
    const token = Buffer.alloc(32, 0x5b).toString('base64url'); const started = await host.start(token); const client = await createClient(started.url, token, 'Clip observation client');
    const joined = await client.callTool<{ actor: Actor }>('session_manage', { action: 'join', name: 'Clip Observer', projectId: project.id });
    const selection = (): ProcessedAudioWaveformRequest => { const current = projects.getProject(project.id)!; return { projectId: current.id, clipId: clip.id, expectedProjectRevision: current.revision, expectedClipRevision: current.clips[clip.id].revision, expectedAssetRevision: current.assets[asset.id].revision, expectedAssetSha256: current.assets[asset.id].sha256 }; };
    const args = () => ({ action: 'observe-clip', ...selection() });
    return { project, clip, asset, bytes, path, edit, token, started, client, joined, selection, args };
  }

  it('discovers strict required observation guards and returns actual PCM peaks before track gain without writes/jobs/edits/playback', async () => {
    const h = await setup(); const listed = await h.client.rpc<{ tools: Array<{ name: string; description: string; inputSchema: { oneOf: Array<{ title: string; required: string[] }> } }> }>('tools/list', {});
    const tool = listed.tools.find(value => value.name === 'media_manage')!;
    expect(tool.description).toContain('Observe-clip shares cost-one fair admission');
    expect(tool.inputSchema.oneOf.find(value => value.title.startsWith('observe-clip:'))?.required).toEqual(['action', 'projectId', 'clipId', 'expectedProjectRevision', 'expectedClipRevision', 'expectedAssetRevision', 'expectedAssetSha256']);
    const help = await h.client.callTool<{ capabilities: { clipWaveform: string } }>('aimuse_help', { topic: 'rendering' });
    expect(help.capabilities.clipWaveform).toContain('observe-clip'); expect(help.capabilities.clipWaveform).toContain('clip-before-track-processing');
    const before = projects.getProject(h.project.id); const apply = vi.spyOn(projects, 'apply'); const derive = vi.spyOn(projects, 'applyDerived'); const render = vi.spyOn(audio, 'render'); const start = vi.spyOn(audio, 'start'); const transport = vi.spyOn(audio, 'transport'); const files = vi.spyOn(authority, 'file');
    const result = await h.client.callTool<Observation>('media_manage', h.args());
    expect(result).toMatchObject({ scope: 'clip-before-track-processing', projectId: h.project.id, projectRevision: before!.revision, clipId: h.clip.id, clipRevision: 0, assetId: h.asset.id, assetRevision: 0, assetSha256: h.asset.sha256, sourceSha256: h.asset.sha256, sampleRate: 48000, channels: 2, startTick: 240, endTick: 1200, frames: 24000, framesPerBin: 24, warnings: [] });
    expect(result.peaks).toHaveLength(1000); expect([result.peaks[0], result.peaks.at(-1)]).toEqual([0.125, 0.5]);
    expect(projects.getProject(h.project.id)).toEqual(before); expect(projects.listJobs()).toEqual([]); expect(await readFile(h.path)).toEqual(h.bytes);
    for (const spy of [apply, derive, render, start, transport, files]) expect(spy).not.toHaveBeenCalled();
    await expect(access(join(root, 'managed'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects missing/invalid/foreign action fields before observation and requires explicit project identity', async () => {
    const h = await setup(); const observe = vi.spyOn(media, 'processedWaveform'); const before = projects.getProject(h.project.id);
    const invalid: Record<string, unknown>[] = ['projectId', 'clipId', 'expectedProjectRevision', 'expectedClipRevision', 'expectedAssetRevision', 'expectedAssetSha256'].map(key => { const value: Record<string, unknown> = h.args(); delete value[key]; return value; });
    invalid.push(...[{ expectedProjectRevision: -1 }, { expectedClipRevision: 0.5 }, { expectedAssetRevision: Number.MAX_SAFE_INTEGER + 1 }, { expectedAssetSha256: 'invalid' }, { clipId: 'c'.repeat(241) }, { paths: [h.path] }, { assetId: h.asset.id }, { startTick: 0 }, { extra: true }].map(change => ({ ...h.args(), ...change })), { action: 'list', projectId: h.project.id, expectedClipRevision: 0 });
    for (const args of invalid) expect((await h.client.rpc<ToolCallResult>('tools/call', { name: 'media_manage', arguments: args })).isError).toBe(true);
    expect(observe).not.toHaveBeenCalled(); expect(projects.getProject(h.project.id)).toEqual(before);
    expect(await h.client.callTool('media_manage', { ...h.args(), projectId: 'closed-project' })).toMatchObject({ error: 'no_open_project' }); expect(observe).not.toHaveBeenCalled();
  });

  it('rejects stale captured revisions/hash/clip before any source read and permits a deliberate fresh observation', async () => {
    const h = await setup(); const reads = vi.spyOn(Reads, 'readBoundedWavBytes'); const before = projects.getProject(h.project.id);
    for (const change of [{ expectedProjectRevision: h.selection().expectedProjectRevision + 1 }, { expectedClipRevision: 1 }, { expectedAssetRevision: 1 }, { expectedAssetSha256: 'd'.repeat(64) }, { clipId: 'missing-clip' }]) expect((await h.client.rpc<ToolCallResult>('tools/call', { name: 'media_manage', arguments: { ...h.args(), ...change } })).isError).toBe(true);
    expect(reads).not.toHaveBeenCalled(); expect(projects.getProject(h.project.id)).toEqual(before);
    expect((await h.client.callTool<Observation>('media_manage', h.args())).peaks[0]).toBe(0.125); expect(reads).toHaveBeenCalledOnce();
  });

  it('refuses changed verified WAV bytes before effects and accepts restored bytes without retrying automatically', async () => {
    const h = await setup(); const reads = vi.spyOn(Reads, 'readBoundedWavBytes'); const before = projects.getProject(h.project.id);
    const changed = Buffer.from(h.bytes); changed[changed.length - 1] ^= 1; await writeFile(h.path, changed);
    const failed = await h.client.rpc<ToolCallResult>('tools/call', { name: 'media_manage', arguments: h.args() }); expect(failed.isError).toBe(true); expect(failed.content[0]?.text).toContain('recorded asset identity'); expect(reads).toHaveBeenCalledOnce();
    expect(projects.getProject(h.project.id)).toEqual(before); expect(projects.listJobs()).toEqual([]); await expect(access(join(root, 'managed'))).rejects.toMatchObject({ code: 'ENOENT' });
    await writeFile(h.path, h.bytes); expect((await h.client.callTool<Observation>('media_manage', h.args())).peaks.at(-1)).toBe(0.5); expect(reads).toHaveBeenCalledTimes(2);
  });

  it.each(['project', 'route'] as const)('rejects an in-flight %s change without replacing peer state, then observes the fresh subject', async change => {
    const h = await setup(); const read = Reads.readBoundedWavBytes; let release!: () => void; let entered!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); const started = new Promise<void>(resolve => { entered = resolve; });
    vi.spyOn(Reads, 'readBoundedWavBytes').mockImplementationOnce(async (...args) => { entered(); await gate; return read(...args); });
    const pending = h.client.rpc<ToolCallResult>('tools/call', { name: 'media_manage', arguments: h.args() });
    try {
      await started;
      if (change === 'project') await h.edit([{ kind: 'clip.update', clipId: h.clip.id, expectedRevision: 0, changes: { gainDb: 0 } }]);
      else { const redirected = join(root, 'redirected-clip-source.wav'); await writeFile(redirected, h.bytes); projects.registerAssetSource(h.asset.id, redirected); }
      const peer = projects.getProject(h.project.id); release(); const failed = await pending; expect(failed.isError).toBe(true); expect(failed.content[0]?.text).toContain('changed while rendering'); expect(projects.getProject(h.project.id)).toEqual(peer);
      const current = await h.client.callTool<Observation>('media_manage', h.args()); expect(current.peaks[0]).toBe(change === 'project' ? 0.25 : 0.125); expect(current.projectRevision).toBe(peer!.revision);
    } finally { release(); await Promise.allSettled([pending]); }
  });

  async function occupyObservationLanes(h: Awaited<ReturnType<typeof setup>>) {
    const blockers = await Promise.all(Array.from({ length: 4 }, (_, i) => createClient(h.started.url, h.token, `Observation lane ${i}`)));
    await Promise.all(blockers.map((client, i) => client.callTool('session_manage', { action: 'join', name: `Lane Observer ${i}`, projectId: h.project.id })));
    const original = media.processedWaveform.bind(media); let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); let active = 0;
    const observe = vi.spyOn(media, 'processedWaveform').mockImplementation(async args => { active++; await gate; return original(args); });
    const requests = blockers.map(client => client.rpc<ToolCallResult>('tools/call', { name: 'media_manage', arguments: h.args() }));
    await vi.waitFor(() => expect(active).toBe(4), { timeout: 1000, interval: 5 });
    return { release, requests, observe };
  }

  it('uses bounded fair admission with zero-observation queued cancellation, explicit busy guidance and reusable lanes', async () => {
    const h = await setup(); const reads = vi.spyOn(Reads, 'readBoundedWavBytes'); const lanes = await occupyObservationLanes(h); const queued = Array.from({ length: 4 }, () => h.client.callTool<Record<string, unknown>>('media_manage', h.args()));
    try {
      await vi.waitFor(() => expect(projects.getMcpInfo().sessions.find(value => value.actor.id === h.joined.actor.id)?.queueDepth).toBe(4), { timeout: 1000, interval: 5 });
      const before = projects.getProject(h.project.id); expect(lanes.observe).toHaveBeenCalledTimes(4); expect(reads).not.toHaveBeenCalled();
      const busy = await h.client.callTool<{ status: string; scheduler: { code: string }; next: { guidance: string } }>('media_manage', h.args()); expect(busy).toMatchObject({ status: 'busy', scheduler: { code: 'actor_queue_full' } }); expect(busy.next.guidance).toContain('No processed clip waveform source read or processing started'); expect(busy.next.guidance).toContain('fresh project/clip/asset revisions and source hash');
      expect(host.cancelQueuedMutations(h.project.id)).toBe(4); const cancelled = await Promise.all(queued); expect(cancelled.every(value => value.status === 'cancelled')).toBe(true); expect(cancelled.every(value => String((value.next as { guidance: string }).guidance).includes('No processed clip waveform'))).toBe(true); expect(lanes.observe).toHaveBeenCalledTimes(4); expect(reads).not.toHaveBeenCalled(); expect(projects.getProject(h.project.id)).toEqual(before);
      lanes.release(); const running = await Promise.all(lanes.requests); expect(running.every(value => !value.isError)).toBe(true); expect(reads).toHaveBeenCalledOnce(); expect((await h.client.callTool<Observation>('media_manage', h.args())).peaks[0]).toBe(0.125); expect(projects.getProject(h.project.id)).toEqual(before); expect(projects.listJobs()).toEqual([]);
    } finally { host.cancelQueuedMutations(h.project.id); lanes.release(); await Promise.allSettled([...queued, ...lanes.requests]); }
  });

  it('retains queued captured revisions instead of rebinding them after a peer edit and releases admission after refusal', async () => {
    const h = await setup(); const reads = vi.spyOn(Reads, 'readBoundedWavBytes'); const lanes = await occupyObservationLanes(h);
    const pending = h.client.rpc<ToolCallResult>('tools/call', { name: 'media_manage', arguments: h.args() });
    try {
      await vi.waitFor(() => expect(projects.getMcpInfo().sessions.find(value => value.actor.id === h.joined.actor.id)?.queueDepth).toBe(1), { timeout: 1000, interval: 5 });
      await h.edit([{ kind: 'clip.update', clipId: h.clip.id, expectedRevision: 0, changes: { gainDb: 0 } }]); const peer = projects.getProject(h.project.id); lanes.release();
      expect((await pending).isError).toBe(true); expect((await Promise.all(lanes.requests)).every(value => value.isError)).toBe(true); expect(reads).not.toHaveBeenCalled(); expect(projects.getProject(h.project.id)).toEqual(peer);
      expect((await h.client.callTool<Observation>('media_manage', h.args())).peaks[0]).toBe(0.25); expect(reads).toHaveBeenCalledOnce(); expect(projects.listJobs()).toEqual([]);
    } finally { host.cancelQueuedMutations(h.project.id); lanes.release(); await Promise.allSettled([pending, ...lanes.requests]); }
  });
});
