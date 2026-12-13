import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest, type ClientRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/server';
import { parseMidi, writeMidi, type MidiData } from 'midi-file';
import { MAX_MIDI_IMPORT_EVENTS } from '../../src/main/midi-import';
import { createId, createTrack, entityBase, HUMAN_ACTOR, nowIso, type AIMuseProject, type AsyncJob, type AuthorityPolicy, type GenerationProvenance, type MediaAsset, type MidiClip, type ProjectTransaction } from '@aimuse/core';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { makeBuiltinDevice, makeMidiClip, makeNote } from '../../src/renderer/editor-helpers';
import { captureMidiEventPhrase, insertMidiEventPhrase, prepareMidiEventCut, performMidiEventCut } from '../../src/renderer/midi-event-phrase';
import { captureMidiEventTransform, transformMidiEvents } from '../../src/renderer/midi-event-transform';
import { midiEventsMove, moveMidiEvents } from '../../src/renderer/midi-event-gesture';
import { parseMidiEventClipboard, serializeMidiEventClipboard } from '../../src/common/midi-event-clipboard';
import { automationClipboardFromSelection, automationClipboardTarget, automationPhraseFromClipboard, duplicateAutomationPhrase } from '../../src/renderer/automation-duplication';
import { makeDeviceAutomation } from '../../src/renderer/automation-parameter';
import { prepareAutomationCut, performAutomationCut } from '../../src/renderer/automation-cut';
import { parseAutomationClipboard, serializeAutomationClipboard } from '../../src/common/automation-clipboard';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { ExportManager } from '../../src/main/export-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { McpHost, type McpSessionLifecycleHooks } from '../../src/main/mcp-host';
import { MediaManager } from '../../src/main/media-manager';
import { saveProjectFolder } from '../../src/main/persistence';
import { PluginManager } from '../../src/main/plugin-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { sha256Json } from '../../src/main/trace-replay-audit';
import type { WorkspaceEvent } from '../../src/common/contracts';

interface RpcResponse { jsonrpc: '2.0'; id?: string | number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: Record<string, unknown> }
interface NotificationStream { messages: RpcResponse[]; done: Promise<void>; abort: () => void; failure: () => unknown }
interface RawHttpResponse { status: number; headers: Record<string, string | string[] | undefined>; body: string }

describe('authenticated localhost MCP contract', () => {
  let uiAttached = false;
  let root: string;
  let audio: AudioEngineController;
  let projects: ProjectService;
  let authority: AuthorityManager;
  let media: MediaManager;
  let plugins: PluginManager;
  let exports: ExportManager;
  let host: McpHost;
  let url: string;
  const token = Buffer.alloc(32, 0x74).toString('base64url');

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-mcp-'));
    audio = new AudioEngineController();
    uiAttached = false;
    projects = new ProjectService({
      isUiAttached: () => uiAttached, appVersion: 'test', checkpointRoot: join(root, 'checkpoints'),
      journal: new RecoveryJournal(join(root, 'recovery')),
      trace: new TransactionTraceStore(join(root, 'traces')), audio,
    });
    authority = new AuthorityManager();
    media = new MediaManager(join(root, 'managed'), projects, authority);
    plugins = new PluginManager(join(root, 'plugins.json'), undefined, projects, authority);
    exports = new ExportManager(projects, audio, authority);
    host = new McpHost({ appVersion: 'test', profileId: 'A'.repeat(64), portSettingsPath: join(root, 'mcp-port.json'), cacheRoot: join(root, 'managed'), projects, audio, authority, media, plugins, exports });
    await audio.start();
    await projects.initialize();
    await plugins.initialize();
    url = (await host.start(token)).url;
  });

  afterEach(async () => {
    await host.stop();
    await audio.stop();
    await rm(root, { recursive: true, force: true });
  });

  async function request(body: unknown, sessionId?: string): Promise<{ response: Response; message?: RpcResponse }> {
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
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      const messages = text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => JSON.parse(line.slice(5).trim()) as RpcResponse);
      return { response, message: messages.at(-1) };
    }
    return { response, message: JSON.parse(text) as RpcResponse };
  }

  function getHealth(): Promise<Response> {
    return fetch(url.replace('/mcp', '/health'), { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } });
  }

  async function initialize(): Promise<{ sessionId: string; message: RpcResponse }> {
    const initialized = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'AIMuse contract test', version: '1' } } });
    expect(initialized.response.status).toBe(200);
    const sessionId = initialized.response.headers.get('mcp-session-id');
    expect(sessionId).toBeTruthy();
    await request({ jsonrpc: '2.0', method: 'notifications/initialized' }, sessionId!);
    return { sessionId: sessionId!, message: initialized.message! };
  }

  async function restartHostWithLifecycleHooks(sessionLifecycleHooks: McpSessionLifecycleHooks): Promise<void> {
    await host.stop();
    host = new McpHost({
      appVersion: 'test', profileId: 'A'.repeat(64), portSettingsPath: join(root, 'mcp-port.json'), cacheRoot: join(root, 'managed'),
      projects, audio, authority, media, plugins, exports, sessionLifecycleHooks,
    });
    url = (await host.start(token)).url;
  }

  function beginChunkedPost(target: string, authority: string, firstChunk: string, sessionId?: string): { request: ClientRequest; response: Promise<RawHttpResponse> } {
    let clientRequest!: ClientRequest;
    const response = new Promise<RawHttpResponse>((resolvePromise, reject) => {
      clientRequest = httpRequest(target, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${authority}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          connection: 'close',
          ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
        },
      }, (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        incoming.once('end', () => resolvePromise({ status: incoming.statusCode ?? 0, headers: incoming.headers, body: Buffer.concat(chunks).toString('utf8') }));
      });
      clientRequest.once('error', reject);
    });
    clientRequest.write(firstChunk);
    return { request: clientRequest, response };
  }

  async function openHistoricalProvenanceProject(): Promise<{ projectId: string; provenanceId: string }> {
    const project = projects.getActiveProject()!;
    const source = join(root, 'historical-generated.wav');
    const bytes = Buffer.from('historical generated MCP fixture\n');
    await writeFile(source, bytes);
    const asset: MediaAsset = {
      ...entityBase('asset', HUMAN_ACTOR), kind: 'audio', name: 'Historical generated asset', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.byteLength,
      storage: 'linked', externalPath: source, source: 'generation',
    };
    const provenance: GenerationProvenance = {
      ...entityBase('provenance', HUMAN_ACTOR), assetId: asset.id, provider: 'stability', model: 'legacy-model', kind: 'music',
      prompt: 'Legacy MCP compatibility metadata', referenceAssetIds: [], rightsDeclaration: 'original', transformations: ['authored-before-removal'], experimental: false,
    };
    project.assets[asset.id] = asset;
    project.provenance[provenance.id] = provenance;
    const saved = await saveProjectFolder(project, join(root, 'historical-mcp-provenance'), { appVersion: 'test' });
    await expect(projects.open([saved.projectPath])).resolves.toEqual({ opened: [project.id], warnings: [] });
    expect(projects.getActiveProject()!.provenance[provenance.id]).toEqual(provenance);
    return { projectId: project.id, provenanceId: provenance.id };
  }

  async function openNotificationStream(sessionId: string): Promise<NotificationStream> {
    const controller = new AbortController();
    const response = await fetch(url, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream', 'mcp-session-id': sessionId },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.body).toBeTruthy();
    const messages: RpcResponse[] = [];
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let streamFailure: unknown;
    const consume = (chunk: string) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data) messages.push(JSON.parse(data) as RpcResponse);
      }
    };
    const done = (async () => {
      try {
        while (true) {
          const next = await reader.read();
          if (next.done) break;
          consume(decoder.decode(next.value, { stream: true }));
        }
        consume(decoder.decode());
      } catch (error) {
        if (!controller.signal.aborted) streamFailure = error;
      }
    })();
    return { messages, done, abort: () => controller.abort(), failure: () => streamFailure };
  }

  async function waitForMessages(stream: NotificationStream, count: number): Promise<void> {
    const deadline = Date.now() + 2_000;
    while (stream.messages.length < count && Date.now() < deadline) await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
    expect(stream.messages).toHaveLength(count);
  }

  async function closeSession(sessionId: string, stream: NotificationStream): Promise<void> {
    const response = await fetch(url, { method: 'DELETE', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'mcp-session-id': sessionId } });
    expect([200, 202, 204]).toContain(response.status);
    await stream.done;
    expect(stream.failure()).toBeUndefined();
  }

  let sequence = 0;
  function createRequestId(): number { sequence += 1; return sequence; }

  it('exposes project source cue authoring through authenticated schemas, asset locks, atomic guarded edits and actor history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    const actor = (await call('session_manage', { action: 'join', name: 'Source cue composer' })).actor as { id: string }; const project = projects.getActiveProject()!;
    const bytes = encodeFloat32Wav([new Float32Array(16)], 48000); const path = join(root, 'cue-source.wav'); await writeFile(path, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Cue source', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: 48000, channels: 1, durationSamples: 16, sampleCues: [{ id: 7, frame: 12, label: 'Tail é' }, { id: 0, frame: 0, label: 'Attack' }] };
    expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Seed source cue metadata', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'asset.add', asset }] }, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); projects.registerAssetSource(asset.id, path);
    const schemas = (await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'asset.cue.update' })).schemas as Record<string, { properties: Record<string, any>; required: string[] }>;
    const schema = schemas['asset.cue.update']; expect(schema.required).toEqual(expect.arrayContaining(['assetId', 'cueId', 'changes'])); expect(schema.required).not.toContain('expectedRevision'); expect(schema.properties.cueId).toMatchObject({ type: 'integer', minimum: 0, maximum: 0xffff_ffff }); expect(schema.properties.changes.additionalProperties).toBe(false); expect(schema.properties.changes.properties.frame).toMatchObject({ type: 'integer', minimum: 0, maximum: 0xffff_ffff }); expect(schema.properties.changes.properties.label.anyOf).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'null' }), expect.objectContaining({ type: 'string', maxLength: 500 })]));
    const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Edit project source cue', commitMode: 'direct', operations }); const read = async () => (await call('project_observe', { projectId: project.id })).project as AIMuseProject;
    const operation = { kind: 'asset.cue.update', assetId: asset.id, cueId: 0, expectedRevision: 0, changes: { frame: 3, label: null } }; const before = await read(); const lock = projects.acquireLock({ projectId: project.id, entityIds: [asset.id] }); expect(lock.acquired).toBe(true); expect(await apply([operation])).toMatchObject({ status: 'locked' }); expect(await read()).toEqual(before); projects.releaseLock(lock.lockId!);
    expect(await apply([{ ...operation, changes: { frame: 3, sha256: 'b'.repeat(64) } }])).toMatchObject({ status: 'conflict' }); expect(await apply([{ kind: 'project.rename', name: 'Must roll back' }, { ...operation, cueId: 9 }])).toMatchObject({ status: 'conflict' }); expect(await read()).toEqual(before);
    expect(await apply([operation])).toMatchObject({ status: 'committed' }); const changed = await read(); expect(changed.assets[asset.id]).toMatchObject({ revision: 1, createdBy: HUMAN_ACTOR.id, updatedBy: actor.id, sha256: asset.sha256, externalPath: path, sampleCues: [{ id: 7, frame: 12, label: 'Tail é' }, { id: 0, frame: 3 }] }); expect(changed.activity.at(-1)?.actor.id).toBe(actor.id);
    expect(await apply([{ kind: 'project.rename', name: 'Must roll back' }, operation])).toMatchObject({ status: 'conflict' }); expect(await read()).toEqual(changed);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).assets[asset.id].sampleCues).toEqual(asset.sampleCues); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).assets[asset.id].sampleCues).toEqual(changed.assets[asset.id].sampleCues); expect(await readFile(path)).toEqual(bytes);
  });

  it('exposes and enforces optional Sampler source guards through authenticated atomic edits and history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    const actor = (await call('session_manage', { action: 'join', name: 'Guarded Sampler composer' })).actor as { id: string };
    const project = (await call('project_observe', {})).project as AIMuseProject;
    const path = join(root, 'sampler-source.wav'); const bytes = encodeFloat32Wav([new Float32Array(16)], 48000); await writeFile(path, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Sample.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: 48000, channels: 1, durationSamples: 16 };
    const device = makeBuiltinDevice(project.trackOrder[0], 'sampler');
    expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Seed source fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'asset.add', asset }, { kind: 'device.add', device }] }, HUMAN_ACTOR)).toMatchObject({ status: 'committed' });
    projects.registerAssetSource(asset.id, path);
    const schemas = (await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'device.update' })).schemas as Record<string, { properties: Record<string, Record<string, unknown>>; required: string[] }>;
    expect(schemas['device.update'].properties.expectedAssetRevision).toMatchObject({ type: 'integer', minimum: 0 });
    expect(String(schemas['device.update'].properties.expectedAssetRevision.description)).toContain('effective configured Sampler'); expect(schemas['device.update'].required).not.toContain('expectedAssetRevision');
    expect(JSON.stringify(await call('aimuse_help', { topic: 'composition' }))).toContain('For Sampler device.update');
    const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Select guarded Sampler range', commitMode: 'direct', operations });
    const read = async () => (await call('project_observe', { projectId: project.id })).project as AIMuseProject;
    const sampler = { assetId: asset.id, rootNote: 60, sourceStartSample: 2, sourceDurationSamples: 8, reverse: true, loopEnabled: true }; const before = await read();
    expect(await apply([{ kind: 'project.rename', name: 'Must roll back' }, { kind: 'device.update', deviceId: device.id, expectedRevision: 0, expectedAssetRevision: 1, changes: { sampler } }])).toMatchObject({ status: 'conflict' });
    expect(await read()).toEqual(before);
    expect(await apply([{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, expectedAssetRevision: -1, changes: { sampler } }])).toMatchObject({ status: 'conflict' }); expect(await read()).toEqual(before);
    expect(await apply([{ kind: 'device.update', deviceId: device.id, expectedRevision: 0, expectedAssetRevision: 0, changes: { sampler } }])).toMatchObject({ status: 'committed' });
    const selected = await read(); expect(selected.devices[device.id]).toMatchObject({ sampler, revision: 1, updatedBy: actor.id }); expect(selected.assets).toEqual(before.assets); expect(selected.activity.at(-1)?.actor.id).toBe(actor.id);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id].sampler).toBeUndefined();
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id].sampler).toEqual(sampler); expect((await read()).assets).toEqual(before.assets);
    expect(await readFile(path)).toEqual(bytes);
  });

  it('exposes bounded Sampler loop crossfades through authenticated schemas, device locks, atomic refusal and attributed history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    const actor = (await call('session_manage', { action: 'join', name: 'Crossfade composer' })).actor as { id: string };
    const project = (await call('project_observe', {})).project as AIMuseProject;
    const path = join(root, 'crossfade-source.wav'); const bytes = encodeFloat32Wav([Float32Array.from({ length: 16 }, (_, i) => i / 32)], 48000); await writeFile(path, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Crossfade.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: 48000, channels: 1, durationSamples: 16 };
    const device = makeBuiltinDevice(project.trackOrder[0], 'sampler');
    expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Seed crossfade fixture', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'asset.add', asset }, { kind: 'device.add', device }] }, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); projects.registerAssetSource(asset.id, path);
    const schemas = (await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'device.update' })).schemas as Record<string, { properties: { changes: { properties: { sampler: { properties: Record<string, unknown>; required: string[] } } } } }>;
    const samplerSchema = schemas['device.update'].properties.changes.properties.sampler;
    const rendering = JSON.stringify(await call('aimuse_help', { topic: 'rendering' })); expect(rendering).toContain('loopCrossfadeSamples'); expect(rendering).toContain('shortens each repeated period');
    expect(samplerSchema.properties.loopCrossfadeSamples).toMatchObject({ type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }); expect(samplerSchema.required).not.toContain('loopCrossfadeSamples');
    const sampler = { assetId: asset.id, rootNote: 60, sourceStartSample: 2, sourceDurationSamples: 8, reverse: true, loopEnabled: true, loopCrossfadeSamples: 4 };
    const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Select loop crossfade', commitMode: 'direct', operations });
    const read = async () => (await call('project_observe', { projectId: project.id })).project as AIMuseProject; const before = await read();
    const operation = { kind: 'device.update', deviceId: device.id, expectedRevision: 0, expectedAssetRevision: 0, changes: { sampler } };
    expect(await apply([{ kind: 'project.rename', name: 'Must roll back' }, { ...operation, changes: { sampler: { ...sampler, loopCrossfadeSamples: 5 } } }])).toMatchObject({ status: 'conflict' }); expect(await read()).toEqual(before);
    const lock = projects.acquireLock({ projectId: project.id, entityIds: [device.id] }); expect(lock.acquired).toBe(true);
    try { expect(await apply([operation])).toMatchObject({ status: 'locked', conflict: { entityId: device.id } }); expect(await read()).toEqual(before); }
    finally { projects.releaseLock(lock.lockId!); }
    expect(await apply([operation])).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id]).toMatchObject({ sampler, revision: 1, updatedBy: actor.id }); expect((await read()).assets).toEqual(before.assets);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id].sampler).toBeUndefined();
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id].sampler).toEqual(sampler); expect(await readFile(path)).toEqual(bytes);
  });

  it('exposes fractional Drum Rack pad tuning through authenticated bounds, device locks, atomic edits and attributed history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined();
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    const actor = (await call('session_manage', { action: 'join', name: 'Tuned drum composer' })).actor as { id: string }; const project = (await call('project_observe', {})).project as AIMuseProject;
    const path = join(root, 'tuning-source.wav'); const bytes = encodeFloat32Wav([new Float32Array(16)], 48000); await writeFile(path, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Tuning.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: 48000, channels: 1, durationSamples: 16 }; const device = makeBuiltinDevice(project.trackOrder[0], 'drum-rack');
    expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Seed tuning source', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'asset.add', asset }, { kind: 'device.add', device }] }, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); projects.registerAssetSource(asset.id, path);
    const schemas = (await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'device.update' })).schemas as Record<string, { properties: { changes: { properties: { drumRack: { properties: { pads: { items: { properties: Record<string, unknown>; required: string[] } } } } } } } }>;
    const padSchema = schemas['device.update'].properties.changes.properties.drumRack.properties.pads.items; expect(padSchema.properties.tuneSemitones).toMatchObject({ type: 'number', minimum: -48, maximum: 48 }); expect(padSchema.required).not.toContain('tuneSemitones'); expect(JSON.stringify(await call('aimuse_help', { topic: 'rendering' }))).toContain('tuneSemitones');
    const pads = [{ note: 0, assetId: asset.id, gainDb: -3, tuneSemitones: 0.25 }, { note: 127, assetId: asset.id }];
    const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Tune pads', commitMode: 'direct', operations }); const read = async () => (await call('project_observe', { projectId: project.id })).project as AIMuseProject; const before = await read();
    const operation = { kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack: { pads } } };
    expect(await apply([{ kind: 'project.rename', name: 'Must roll back' }, { ...operation, changes: { drumRack: { pads: [{ ...pads[0], tuneSemitones: 48.001 }] } } }])).toMatchObject({ status: 'conflict' }); expect(await read()).toEqual(before);
    const lock = projects.acquireLock({ projectId: project.id, entityIds: [device.id] }); expect(lock.acquired).toBe(true); try { expect(await apply([operation])).toMatchObject({ status: 'locked', conflict: { entityId: device.id } }); expect(await read()).toEqual(before); } finally { projects.releaseLock(lock.lockId!); }
    expect(await apply([operation])).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id]).toMatchObject({ drumRack: { pads }, updatedBy: actor.id }); expect((await read()).assets).toEqual(before.assets); expect((await read()).clips).toEqual(before.clips);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id].drumRack).toEqual(device.drumRack);
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id].drumRack).toEqual({ pads }); expect(await readFile(path)).toEqual(bytes);
  });

  it('exposes Drum Rack choke groups through authenticated integer bounds, device locks, atomic edits and attributed history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined();
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    const actor = (await call('session_manage', { action: 'join', name: 'Grouped drum composer' })).actor as { id: string }; const project = (await call('project_observe', {})).project as AIMuseProject;
    const path = join(root, 'grouped-source.wav'); const bytes = encodeFloat32Wav([new Float32Array(16)], 48000); await writeFile(path, bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Grouped.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked', externalPath: path, sampleRate: 48000, channels: 1, durationSamples: 16 }; const device = makeBuiltinDevice(project.trackOrder[0], 'drum-rack');
    expect(await projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Seed grouped source', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'asset.add', asset }, { kind: 'device.add', device }] }, HUMAN_ACTOR)).toMatchObject({ status: 'committed' }); projects.registerAssetSource(asset.id, path);
    const schemas = (await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'device.update' })).schemas as Record<string, { properties: { changes: { properties: { drumRack: { properties: { pads: { items: { properties: Record<string, unknown>; required: string[] } } } } } } } }>;
    const padSchema = schemas['device.update'].properties.changes.properties.drumRack.properties.pads.items; expect(padSchema.properties.chokeGroup).toMatchObject({ type: 'integer', minimum: 0, maximum: 16 }); expect(padSchema.required).not.toContain('chokeGroup'); const rendering = JSON.stringify(await call('aimuse_help', { topic: 'rendering' })); expect(rendering).toContain('chokeGroup'); expect(rendering).toContain('track.clipIds'); expect(rendering).toContain('Hard cuts may click');
    const pads = [{ note: 0, assetId: asset.id, chokeGroup: 0 }, { note: 36, assetId: asset.id, gainDb: -3, tuneSemitones: 0.25, chokeGroup: 16 }, { note: 127, assetId: asset.id, chokeGroup: 16 }];
    const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Group pads', commitMode: 'direct', operations }); const read = async () => (await call('project_observe', { projectId: project.id })).project as AIMuseProject; const before = await read(); const operation = { kind: 'device.update', deviceId: device.id, expectedRevision: 0, changes: { drumRack: { pads } } };
    for (const chokeGroup of [-1, 0.5, 17]) { expect(await apply([{ kind: 'project.rename', name: 'Must roll back' }, { ...operation, changes: { drumRack: { pads: [{ ...pads[1], chokeGroup }] } } }])).toMatchObject({ status: 'conflict' }); expect(await read()).toEqual(before); }
    const lock = projects.acquireLock({ projectId: project.id, entityIds: [device.id] }); expect(lock.acquired).toBe(true); try { expect(await apply([operation])).toMatchObject({ status: 'locked', conflict: { entityId: device.id } }); expect(await read()).toEqual(before); } finally { projects.releaseLock(lock.lockId!); }
    expect(await apply([operation])).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id]).toMatchObject({ drumRack: { pads }, updatedBy: actor.id }); expect((await read()).assets).toEqual(before.assets); expect((await read()).clips).toEqual(before.clips);
    const committed = await read(); expect(await apply([{ ...operation, changes: { drumRack: { pads: [] } } }])).toMatchObject({ status: 'conflict' }); expect(await read()).toEqual(committed);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id].drumRack).toEqual(device.drumRack); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).devices[device.id].drumRack).toEqual({ pads }); expect(await readFile(path)).toEqual(bytes);
  });

  it('exposes automation bypass through authenticated schemas, guarded edits and actor history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    const joined = await call('session_manage', { action: 'join', name: 'Automation bypass composer' }); const actor = joined.actor as { id: string };
    const project = (await call('project_observe', {})).project as AIMuseProject;
    for (const operationKind of ['automation.lane.add', 'automation.lane.update']) expect(JSON.stringify((await call('aimuse_help', { topic: 'operation-schemas', operationKind })).schemas)).toContain('bypassed');
    expect(JSON.stringify(await call('aimuse_help', { topic: 'rendering' }))).toContain('changes.bypassed=true');
    const point = { ...entityBase('point'), tick: 0, value: 0.5, curve: 'hold' };
    const lane = { ...entityBase('lane'), trackId: project.trackOrder[0], target: { kind: 'track', parameter: 'gainDb' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: false };
    expect(await call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Add legacy-style lane', operations: [{ kind: 'automation.lane.add', lane }] })).toMatchObject({ status: 'committed' });
    const current = () => projects.getActiveProject()!.automationLanes[lane.id]; const before = structuredClone(current()); expect(before.bypassed).toBeUndefined(); expect(before.createdBy).toBe(actor.id);
    const apply = (bypassed: boolean, expectedRevision: number) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Toggle automation bypass', operations: [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed }, expectedRevision }] });
    const lock = projects.acquireLock({ projectId: project.id, entityIds: [lane.id] }); expect(lock.acquired).toBe(true);
    try { expect(await apply(true, before.revision)).toMatchObject({ status: 'locked', conflict: { entityId: lane.id, retryable: true } }); expect(current()).toEqual(before); }
    finally { projects.releaseLock(lock.lockId!); }
    expect(await apply(true, before.revision + 1)).toMatchObject({ status: 'conflict' }); expect(current()).toEqual(before);
    expect(await apply(true, before.revision)).toMatchObject({ status: 'committed' }); expect(current()).toMatchObject({ bypassed: true, updatedBy: actor.id, visible: false, armed: false }); expect(current().points).toEqual(before.points);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(current().bypassed).toBeUndefined();
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(current().bypassed).toBe(true);
    const revision = projects.getActiveProject()!.revision;
    const invalid = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'project_apply', arguments: { projectId: project.id, clientOperationId: createId('op'), label: 'Invalid bypass', operations: [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: 'true' } }] } } }, sessionId);
    expect((invalid.message?.result?.structuredContent as { data: Record<string, unknown> }).data).toMatchObject({ status: 'conflict' }); expect(JSON.stringify(invalid.message?.result)).toContain('bypassed'); expect(projects.getActiveProject()!.revision).toBe(revision);
    expect(await apply(false, current().revision)).toMatchObject({ status: 'committed' }); const observed = (await call('project_observe', {})).project as AIMuseProject;
    expect(observed.automationLanes[lane.id]).toMatchObject({ bypassed: false, points: before.points, pointOrder: before.pointOrder });
  });

  it('authors audible Utility automation through authenticated tools with revision, lock and undo protection', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    const actor = (await call('session_manage', { action: 'join', name: 'Utility automation composer' })).actor as { id: string };
    const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { utility: string; unsupported: string };
    expect(capabilities.utility).toContain('min + normalized*(max-min)'); expect(capabilities.unsupported).toContain('other than Utility gain/width');
    for (const operationKind of ['automation.lane.add', 'automation.point.upsert', 'automation.point.delete']) expect(JSON.stringify((await call('aimuse_help', { topic: 'operation-schemas', operationKind })).schemas)).toContain('expectedDeviceRevision');
    const device = { ...entityBase('device'), trackId: track.id, name: 'Utility', format: 'builtin', builtinKind: 'utility', bypassed: false, degraded: false, latencySamples: 0, parameters: { gain: { id: 'gain', name: 'Gain', value: 0, defaultValue: 0, min: -48, max: 24, unit: 'dB', automatable: true } } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Utility test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    expect(await apply('Add Utility phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    const baseline = await measure(); const point = { ...entityBase('point'), tick: 0, value: 0.5, curve: 'hold' };
    const lane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: false };
    expect(await apply('Automate Utility gain', [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 }])).toMatchObject({ status: 'committed' });
    const current = () => projects.getActiveProject()!.automationLanes[lane.id]; expect(current().createdBy).toBe(actor.id);
    const automated = await measure(); expect(automated.tracks[track.id].rmsL / baseline.tracks[track.id].rmsL).toBeCloseTo(10 ** (-12 / 20), 6); expect(automated.revision).toBe(projects.getActiveProject()!.revision);
    const update = (revision: number) => apply('Edit Utility point', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...current().points[point.id], value: 1 }, expectedRevision: revision, expectedDeviceRevision: 0 }]);
    const before = structuredClone(current()); expect(await update(before.revision + 1)).toMatchObject({ status: 'conflict' }); expect(current()).toEqual(before);
    expect(await apply('Rename Utility', [{ kind: 'device.update', deviceId: device.id, changes: { name: 'Renamed Utility' }, expectedRevision: 0 }])).toMatchObject({ status: 'committed' });
    expect(await update(before.revision)).toMatchObject({ status: 'conflict' }); expect(current()).toEqual(before);
    const lock = projects.acquireLock({ projectId: project.id, entityIds: [device.id] }); expect(lock.acquired).toBe(true);
    try { expect(await update(before.revision)).toMatchObject({ status: 'locked' }); expect(current()).toEqual(before); } finally { projects.releaseLock(lock.lockId!); }
    expect(await apply('Bypass Utility automation', [{ kind: 'automation.lane.update', laneId: lane.id, changes: { bypassed: true }, expectedRevision: before.revision }])).toMatchObject({ status: 'committed' });
    expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(automated.tracks[track.id]);
  });

  it('transfers device automation clipboard phrases through public edits with parameter locks, atomic history and stale Cut protection', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    const actor = (await call('session_manage', { action: 'join', name: 'Clipboard recipient' })).actor as { id: string };
    const project = (await call('project_observe', {})).project as AIMuseProject;
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const sourceDevice = makeBuiltinDevice(project.trackOrder[0], 'utility'); const targetDevice = makeBuiltinDevice(project.trackOrder[0], 'utility'); Object.assign(targetDevice.parameters.gain, { min: -24, max: 12 });
    expect(await apply('Add clipboard devices', [sourceDevice, targetDevice].map(device => ({ kind: 'device.add', device })))).toMatchObject({ status: 'committed' });
    const current = () => projects.getActiveProject()!;
    const source = makeDeviceAutomation(current(), sourceDevice.trackId, { kind: 'device', deviceId: sourceDevice.id, parameterId: 'gain' });
    const points = [0.5, 2 / 3].map((value, i) => ({ ...entityBase('point'), tick: 123 + i * 654, value, curve: 'bezier' as const, tension: -0.5 })); source.points = Object.fromEntries(points.map(point => [point.id, point])); source.pointOrder = points.map(point => point.id);
    const target = makeDeviceAutomation(current(), targetDevice.trackId, { kind: 'device', deviceId: targetDevice.id, parameterId: 'gain' });
    expect(await apply('Add clipboard lanes', [source, target].map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' });
    const payload = parseAutomationClipboard(serializeAutomationClipboard(automationClipboardFromSelection(current().automationLanes[source.id], source.pointOrder, current())));
    const phrase = automationPhraseFromClipboard(payload, automationClipboardTarget(current(), target)); const inserted = duplicateAutomationPhrase(current().automationLanes[target.id], phrase, '6001');
    const paste = () => apply('Paste device automation', inserted.operations.map(op => ({ ...op, expectedDeviceRevision: 0 })));
    const before = structuredClone(current().automationLanes[target.id]); const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: targetDevice.id, parameterId: 'gain' } }); expect(lock.acquired).toBe(true);
    try { expect(await paste()).toMatchObject({ status: 'locked' }); expect(current().automationLanes[target.id]).toEqual(before); } finally { projects.releaseLock(lock.lockId!); }
    expect(await paste()).toMatchObject({ status: 'committed' });
    inserted.points.forEach((point, i) => expect(current().automationLanes[target.id].points[point.id]).toMatchObject({ tick: 6001 + i * 654, value: [1 / 3, 2 / 3][i], createdBy: actor.id, tension: -0.5 }));
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(current().automationLanes[target.id].pointOrder).toEqual(before.pointOrder);
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(current().automationLanes[target.id].pointOrder).toHaveLength(3);
    let text = ''; const cutPlan = () => prepareAutomationCut(current(), current().automationLanes[source.id], source.pointOrder);
    const actions = { write: async (value: unknown) => { text = serializeAutomationClipboard(value); return { ok: true as const }; }, mayDelete: () => true, apply: async (edit: ProjectTransaction) => (await apply(edit.label, edit.operations)).status === 'committed' };
    const sourceLock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: sourceDevice.id, parameterId: 'gain' } }); expect(sourceLock.acquired).toBe(true);
    try { expect(await performAutomationCut(cutPlan(), actions)).toEqual({ status: 'copied', reason: 'rejected' }); expect(current().automationLanes[source.id].pointOrder).toEqual(source.pointOrder); } finally { projects.releaseLock(sourceLock.lockId!); }
    expect(parseAutomationClipboard(text)).toEqual(payload); expect(await performAutomationCut(cutPlan(), actions)).toEqual({ status: 'cut' }); expect(current().automationLanes[source.id].pointOrder).toEqual([]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(current().automationLanes[source.id].pointOrder).toEqual(source.pointOrder);
    const stale = cutPlan(); const beforeStale = structuredClone(current().automationLanes[source.id]);
    expect(await performAutomationCut(stale, { ...actions, write: async value => { const result = await actions.write(value); expect(await apply('Concurrent source device change', [{ kind: 'device.update', deviceId: sourceDevice.id, changes: { bypassed: true }, expectedRevision: current().devices[sourceDevice.id].revision }])).toMatchObject({ status: 'committed' }); return result; } })).toEqual({ status: 'copied', reason: 'rejected' });
    expect(current().automationLanes[source.id]).toEqual(beforeStale); expect(parseAutomationClipboard(text)).toEqual(payload);
  });

  it('imports a large MIDI through authenticated tools and rejects an over-budget file without blocking the next file', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'Large MIDI importer' });
    const project = projects.getActiveProject()!; const acceptedCount = 130_000;
    const createFile = async (name: string, count: number) => {
      const events: MidiData['tracks'][number] = Array.from({ length: count }, () => ({ deltaTime: 1, type: 'controller', channel: 3, controllerType: 11, value: 64 }));
      events.push({ deltaTime: 0, type: 'endOfTrack' });
      const path = join(root, name); await writeFile(path, Uint8Array.from(writeMidi({ header: { format: 0, numTracks: 1, ticksPerBeat: 480 }, tracks: [events] }))); return path;
    };
    const rejected = await createFile('over-budget.mid', MAX_MIDI_IMPORT_EVENTS); const accepted = await createFile('large.mid', acceptedCount);
    const now = Date.now(); await authority.install({ version: 1, id: 'large-midi-import', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), maxRuntimeMinutes: 5, readRoots: [root], writeRoots: [], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false });
    const result = await call('media_manage', { action: 'import', projectId: project.id, paths: [rejected, accepted] });
    expect(result.imported).toHaveLength(1); expect(result.warnings).toEqual([expect.stringMatching(/over-budget.mid: MIDI import exceeds the 200,000 source event limit/)]);
    const current = projects.getActiveProject()!; expect(current.revision).toBe(project.revision + 1);
    expect(Object.values(current.assets).map(asset => asset.name)).toEqual(['large.mid']);
    const clips = Object.values(current.clips).filter(clip => clip.kind === 'midi'); expect(clips).toHaveLength(1);
    expect(clips[0].controlOrder).toHaveLength(acceptedCount); expect(clips[0].durationTicks).toBe(acceptedCount * 2 + 1);
  }, 60_000);

  it('exports and reimports ordered MIDI controllers through authenticated tools', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'MIDI interchange composer' });
    const project = (await call('project_observe', {})).project as AIMuseProject;
    const sequence = [[101, 0], [100, 0], [6, 2], [38, 0], [101, 127], [100, 127], [127, 0]];
    const clip = makeMidiClip(project.trackOrder[0], 0);
    const controls = sequence.map(([controller, value]) => ({ ...entityBase('cc'), tick: 0, controller, value: value / 127, channel: 2 }));
    clip.controls = Object.fromEntries([...controls].reverse().map(event => [event.id, event])); clip.controlOrder = controls.map(event => event.id);
    const note = { ...makeNote(0, 60, 240, 0.8), channel: 2 }; clip.notes = { [note.id]: note }; clip.noteOrder = [note.id];
    expect(await call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Add interchange phrase', operations: [{ kind: 'clip.add', clip }] })).toMatchObject({ status: 'committed' });
    const now = Date.now(); await authority.install({ version: 1, id: 'midi-interchange', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), maxRuntimeMinutes: 5, readRoots: [root], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false });
    const exportFile = async (destination: string, trackIds?: string[]) => {
      const started = await call('export_manage', { projectId: project.id, kind: 'midi', destination, trackIds });
      expect(await call('job_manage', { action: 'wait', jobId: started.jobId, timeoutMs: 5000 })).toMatchObject({ status: 'completed' });
      return parseMidi(await readFile(destination));
    };
    const path = join(root, 'ordered.mid'); const first = await exportFile(path);
    const exported = first.tracks.flat().filter(event => event.type === 'controller');
    expect(exported.map(event => [event.controllerType, event.value])).toEqual(sequence);
    const channelEvents = first.tracks.flat().filter(event => 'channel' in event && event.type !== 'programChange');
    expect(channelEvents[0].type).toBe('controller'); expect(channelEvents[sequence.length].type).toBe('noteOn');
    expect((await call('media_manage', { action: 'import', projectId: project.id, paths: [path] })).warnings).toEqual([]);
    const observed = (await call('project_observe', {})).project as AIMuseProject;
    const imported = Object.values(observed.clips).find(value => value.kind === 'midi' && value.id !== clip.id) as MidiClip;
    expect(imported.controlOrder.map(id => [imported.controls[id].controller, Math.round(imported.controls[id].value * 127)])).toEqual(sequence);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' });
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' });
    const second = await exportFile(join(root, 'roundtrip.mid'), [imported.trackId]);
    expect(second.tracks.flat().filter(event => event.type === 'controller').map(event => [event.controllerType, event.value])).toEqual(sequence);
  });

  it('transfers MIDI event phrases through public edits with audible channel/tie order, locks and atomic history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'MIDI phrase composer' }); const project = (await call('project_observe', {})).project as AIMuseProject;
    const source = makeMidiClip(project.trackOrder[0], 0); source.durationTicks = 1920;
    const events = [0.25, 1, 0.5].map((value, i) => ({ ...entityBase('control'), tick: 0, value, channel: i === 1 ? 1 : 0, controller: 11 })); source.controls = Object.fromEntries(events.map(event => [event.id, event])); source.controlOrder = events.map(event => event.id);
    const target = makeMidiClip(project.trackOrder[0], 0); target.durationTicks = 1920; const note = makeNote(0, 69, 1920, 0.8); target.notes = { [note.id]: note }; target.noteOrder = [note.id];
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    expect(await apply('Add event phrase clips', [source, target].map(clip => ({ kind: 'clip.add', clip })))).toMatchObject({ status: 'committed' });
    const current = () => projects.getActiveProject()!; const currentClip = (id: string) => current().clips[id] as MidiClip;
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    const baseline = await measure(); expect(baseline.tracks[target.trackId].rmsL).toBeGreaterThan(0);
    const phrase = parseMidiEventClipboard(serializeMidiEventClipboard(captureMidiEventPhrase(currentClip(source.id), 'control', [...source.controlOrder].reverse())));
    const insertion = insertMidiEventPhrase(currentClip(target.id), phrase, 'control', '0'); const before = structuredClone(currentClip(target.id));
    const lock = projects.acquireLock({ projectId: project.id, entityIds: [target.id] }); expect(lock.acquired).toBe(true);
    try { expect(await apply('Paste locked event phrase', insertion.operations)).toMatchObject({ status: 'locked' }); expect(currentClip(target.id)).toEqual(before); } finally { projects.releaseLock(lock.lockId!); }
    expect(await apply('Paste event phrase', insertion.operations)).toMatchObject({ status: 'committed' }); expect(currentClip(target.id).controlOrder).toEqual(insertion.ids); expect((await measure()).tracks[target.trackId].rmsL / baseline.tracks[target.trackId].rmsL).toBeCloseTo(0.5, 6);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(currentClip(target.id).controlOrder).toEqual([]); expect((await measure()).tracks[target.trackId]).toEqual(baseline.tracks[target.trackId]);
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(currentClip(target.id).controlOrder).toEqual(insertion.ids);
    const plan = prepareMidiEventCut(current(), currentClip(target.id), 'control', insertion.ids); let copied = '';
    const actions = { write: async (value: unknown) => { copied = serializeMidiEventClipboard(value); return { ok: true as const }; }, mayDelete: () => true, apply: async (edit: ProjectTransaction) => (await apply(edit.label, edit.operations)).status === 'committed' };
    const cutLock = projects.acquireLock({ projectId: project.id, entityIds: [target.id] }); expect(cutLock.acquired).toBe(true);
    try { expect(await performMidiEventCut(plan, actions)).toEqual({ status: 'copied', reason: 'rejected' }); expect(currentClip(target.id).controlOrder).toEqual(insertion.ids); } finally { projects.releaseLock(cutLock.lockId!); }
    expect(parseMidiEventClipboard(copied)).toEqual(phrase); expect(await performMidiEventCut(plan, actions)).toEqual({ status: 'cut' }); expect(currentClip(target.id).controlOrder).toEqual([]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(currentClip(target.id).controlOrder).toEqual(insertion.ids); expect((await measure()).tracks[target.trackId].rmsL / baseline.tracks[target.trackId].rmsL).toBeCloseTo(0.5, 6);
    const prior = (await measure()).tracks[target.trackId];
    expect(await apply('Remove earlier simultaneous controller', [{ kind: 'midi.control.delete', clipId: target.id, eventId: insertion.ids[0], expectedRevision: currentClip(target.id).revision }])).toMatchObject({ status: 'committed' });
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' });
    expect(currentClip(target.id).controlOrder).toEqual(insertion.ids);
    expect(Object.keys(currentClip(target.id).controls)).not.toEqual(insertion.ids);
    expect((await measure()).tracks[target.trackId]).toEqual(prior);
    const transformSource = captureMidiEventTransform(currentClip(target.id), 'control', insertion.ids);
    const transformed = transformMidiEvents(transformSource, { startTick: '0', timeScale: '1', valueScale: '0.5', valueCenter: '0' });
    const transformLock = projects.acquireLock({ projectId: project.id, entityIds: [target.id] }); expect(transformLock.acquired).toBe(true);
    try { expect(await apply('Transform locked MIDI events', transformed.operations)).toMatchObject({ status: 'locked' }); expect(currentClip(target.id).revision).toBe(transformSource.revision); } finally { projects.releaseLock(transformLock.lockId!); }
    expect(await apply('Transform MIDI events', transformed.operations)).toMatchObject({ status: 'committed' });
    expect(currentClip(target.id).controlOrder).toEqual(insertion.ids); expect((await measure()).tracks[target.trackId].rmsL / prior.rmsL).toBeCloseTo(0.5, 6);
    expect(await apply('Stale MIDI event transform', transformed.operations)).toMatchObject({ status: 'conflict' });
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[target.trackId]).toEqual(prior);
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[target.trackId].rmsL / prior.rmsL).toBeCloseTo(0.5, 6);
    const moveSource = currentClip(target.id); const positions = moveMidiEvents(insertion.ids.map(id => moveSource.controls[id]), 'control', 0, 0.25); const movement = midiEventsMove(moveSource, 'control', positions);
    const moveLock = projects.acquireLock({ projectId: project.id, entityIds: [target.id] }); expect(moveLock.acquired).toBe(true);
    try { expect(await apply('Move locked MIDI group', movement)).toMatchObject({ status: 'locked' }); expect(currentClip(target.id)).toEqual(moveSource); } finally { projects.releaseLock(moveLock.lockId!); }
    expect(await apply('Move MIDI group', movement)).toMatchObject({ status: 'committed' }); expect(currentClip(target.id).controlOrder).toEqual(insertion.ids); expect((await measure()).tracks[target.trackId]).toEqual(prior);
    expect(await apply('Stale MIDI group move', movement)).toMatchObject({ status: 'conflict' });
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[target.trackId].rmsL / prior.rmsL).toBeCloseTo(0.5, 6);
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[target.trackId]).toEqual(prior);
  });

  it('authors audible EQ automation through authenticated tools with parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'EQ automation composer' });
    const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { eq: string };
    expect(capabilities.eq).toContain('lowGain/midGain/highGain'); expect(capabilities.eq).toContain('expectedDeviceRevision');
    const device = { ...entityBase('device'), trackId: track.id, name: 'EQ', format: 'builtin', builtinKind: 'eq', bypassed: false, degraded: false, latencySamples: 0, parameters: { midGain: { id: 'midGain', name: 'Mid', value: -12, defaultValue: 0, min: -18, max: 18, unit: 'dB', automatable: true } } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'EQ test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add static EQ phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' });
    const baseline = await measure(); const point = { ...entityBase('point'), tick: 0, value: 1 / 6, curve: 'hold' };
    const lane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId: 'midGain' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
    expect(await apply('Automate EQ', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'midGain', value: 0, expectedRevision: 0 }, { kind: 'automation.lane.add', lane, expectedDeviceRevision: 1 }])).toMatchObject({ status: 'committed' });
    const automated = await measure(); expect(automated.tracks[track.id].rmsL).toBeCloseTo(baseline.tracks[track.id].rmsL, 8);
    const edit = () => apply('Boost EQ point', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 5 / 6 }, expectedRevision: 0, expectedDeviceRevision: 1 }]);
    const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: 'midGain' } }); expect(lock.acquired).toBe(true);
    try { expect(await edit()).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); }
    expect(await edit()).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id].rmsL).toBeGreaterThan(automated.tracks[track.id].rmsL * 1.5);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(automated.tracks[track.id]);
  });

  it('authors audible Saturator automation with exact dry restoration, parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'Saturator automation composer' });
    const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { saturator: string }; expect(capabilities.saturator).toContain('expectedDeviceRevision');
    const device = { ...entityBase('device'), trackId: track.id, name: 'Saturator', format: 'builtin', builtinKind: 'saturator', bypassed: false, degraded: false, latencySamples: 0, parameters: { drive: { id: 'drive', name: 'Drive', value: 3, defaultValue: 3, min: 0, max: 36, unit: 'dB', automatable: true }, mix: { id: 'mix', name: 'Mix', value: 0, defaultValue: 1, min: 0, max: 1, automatable: true } } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Saturator test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add dry Saturator phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const lanes = ['drive', 'mix'].map(parameterId => { const point = { ...entityBase('point'), tick: 0, value: parameterId === 'drive' ? 0.5 : 1, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; });
    expect(await apply('Automate Saturator', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const wet = await measure(); expect(wet.tracks[track.id].rmsL).toBeGreaterThan(baseline.tracks[track.id].rmsL * 1.5);
    const mix = lanes[1]; const point = mix.points[mix.pointOrder[0]]; const dry = () => apply('Restore dry mix', [{ kind: 'automation.point.upsert', laneId: mix.id, point: { ...point, value: 0 }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: 'mix' } }); expect(lock.acquired).toBe(true);
    try { expect(await dry()).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); }
    expect(await dry()).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(wet.tracks[track.id]);
  });

  it('authors Limiter automation with measured peak control, parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'Limiter automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { limiter: string }; expect(capabilities.limiter).toContain('expectedDeviceRevision'); expect(capabilities.limiter).toContain('One linked gain state persists');
    const parameter = (id: string, value: number, min: number, max: number) => ({ id, name: id, value, defaultValue: value, min, max, automatable: true });
    const boost = { ...entityBase('device'), trackId: track.id, name: 'Utility boost', format: 'builtin', builtinKind: 'utility', bypassed: false, degraded: false, latencySamples: 0, parameters: { gain: parameter('gain', 24, -48, 24), width: parameter('width', 1, 0, 2) } };
    const device = { ...entityBase('device'), trackId: track.id, name: 'Limiter', format: 'builtin', builtinKind: 'limiter', bypassed: false, degraded: false, latencySamples: 0, parameters: { ceiling: parameter('ceiling', -1, -12, 0), release: parameter('release', 0.08, 0.001, 1) } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Limiter test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add limited phrase', [{ kind: 'device.add', device: boost }, { kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure(); expect(baseline.tracks[track.id].peakL).toBeCloseTo(10 ** (-1 / 20), 6);
    const lanes = ['ceiling', 'release'].map(parameterId => { const point = { ...entityBase('point'), tick: 0, value: parameterId === 'ceiling' ? 0 : 1, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; });
    expect(await apply('Automate Limiter', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const limited = await measure(); expect(limited.tracks[track.id].peakL).toBeCloseTo(10 ** (-12 / 20), 6); expect(limited.tracks[track.id].rmsL).toBeLessThan(baseline.tracks[track.id].rmsL / 2);
    const editLane = (lane: typeof lanes[number], value: number) => apply('Edit Limiter automation', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    for (const lane of lanes) { const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: lane.target.parameterId } }); expect(lock.acquired).toBe(true); try { expect(await editLane(lane, 0.5)).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await editLane(lanes[0], 1)).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id].peakL).toBeCloseTo(1, 6);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(limited.tracks[track.id]);
  });

  it('authors Gate automation with measured opening, parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'Gate automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { gate: string }; expect(capabilities.gate).toContain('expectedDeviceRevision'); expect(capabilities.gate).toContain('remaining hold and gain persist');
    const parameter = (id: string, value: number, min: number, max: number) => ({ id, name: id, value, defaultValue: value, min, max, automatable: true });
    const device = { ...entityBase('device'), trackId: track.id, name: 'Gate', format: 'builtin', builtinKind: 'gate', bypassed: false, degraded: false, latencySamples: 0, parameters: { threshold: parameter('threshold', 0, -80, 0), release: parameter('release', 0.1, 0.001, 2) } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Gated test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add closed Gate phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const closed = await measure(); expect(closed.tracks[track.id].rmsL).toBe(0);
    const lanes = ['threshold', 'release'].map(parameterId => { const point = { ...entityBase('point'), tick: 0, value: parameterId === 'threshold' ? 0.5 : 1, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; });
    expect(await apply('Automate Gate', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const opened = await measure(); expect(opened.tracks[track.id].rmsL).toBeGreaterThan(0.01);
    const editLane = (lane: typeof lanes[number], value: number) => apply('Edit Gate automation', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    for (const lane of lanes) { const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: lane.target.parameterId } }); expect(lock.acquired).toBe(true); try { expect(await editLane(lane, 0.75)).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await editLane(lanes[0], 1)).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(closed.tracks[track.id]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(opened.tracks[track.id]);
  });

  it('authors Compressor automation with measured attenuation, four parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'Compressor automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { compressor: string; routing: string }; expect(capabilities.compressor).toContain('expectedDeviceRevision'); expect(capabilities.compressor).toContain('envelope persists'); for (const kind of ['Compressor', 'Limiter', 'Gate']) expect(capabilities.routing).toContain(kind);
    const parameter = (id: string, value: number, min: number, max: number) => ({ id, name: id, value, defaultValue: value, min, max, automatable: true });
    const device = { ...entityBase('device'), trackId: track.id, name: 'Compressor', format: 'builtin', builtinKind: 'compressor', bypassed: false, degraded: false, latencySamples: 0, parameters: { threshold: parameter('threshold', -18, -60, 0), ratio: parameter('ratio', 1, 1, 20), attack: parameter('attack', 0.01, 0.0001, 1), release: parameter('release', 0.12, 0.01, 3) } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Compressed test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add unity-ratio phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const lanes = Object.entries({ threshold: 1 / 3, ratio: 9 / 19, attack: 0, release: 1 }).map(([parameterId, value]) => { const point = { ...entityBase('point'), tick: 0, value, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; });
    expect(await apply('Automate Compressor', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const compressed = await measure(); expect(compressed.tracks[track.id].rmsL).toBeLessThan(baseline.tracks[track.id].rmsL * 0.2);
    const editLane = (lane: typeof lanes[number], value: number) => apply('Edit Compressor automation', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    for (const lane of lanes) { const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: lane.target.parameterId } }); expect(lock.acquired).toBe(true); try { expect(await editLane(lane, 0.5)).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'ratio')!, 0)).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(compressed.tracks[track.id]);
  });

  it('authors Delay automation with measured echoes, three parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'Delay automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { delay: string; routing: string }; expect(capabilities.delay).toContain('expectedDeviceRevision'); expect(capabilities.delay).toContain('wet re-entry'); for (const kind of ['Delay', 'Limiter', 'Gate']) expect(capabilities.routing).toContain(kind);
    const parameter = (id: string, value: number, min: number, max: number) => ({ id, name: id, value, defaultValue: value, min, max, automatable: true });
    const device = { ...entityBase('device'), trackId: track.id, name: 'Delay', format: 'builtin', builtinKind: 'delay', bypassed: false, degraded: false, latencySamples: 0, parameters: { time: parameter('time', 0.25, 0.001, 2), feedback: parameter('feedback', 0.35, 0, 0.98), mix: parameter('mix', 0, 0, 1) } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Echo test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add dry phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const lanes = Object.entries({ time: 1, feedback: 1, mix: 1 }).map(([parameterId, value]) => { const point = { ...entityBase('point'), tick: 0, value, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; });
    expect(await apply('Automate Delay', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const delayed = await measure(); expect(baseline.tracks[track.id].rmsL).toBeGreaterThan(0); expect(delayed.tracks[track.id].rmsL).toBe(0);
    const editLane = (lane: typeof lanes[number], value: number) => apply('Edit Delay automation', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    for (const lane of lanes) { const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: lane.target.parameterId } }); expect(lock.acquired).toBe(true); try { expect(await editLane(lane, 0.5)).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'time')!, (0.25 - 0.001) / 1.999)).toMatchObject({ status: 'committed' }); const wet = await measure(); expect(wet.tracks[track.id].rmsL).toBeGreaterThan(0);
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'mix')!, 0)).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(wet.tracks[track.id]);
  });

  it('authors Chorus automation with measured modulation, three parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'Chorus automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { chorus: string; routing: string }; expect(capabilities.chorus).toContain('expectedDeviceRevision'); expect(capabilities.chorus).toContain('Rate changes preserve phase'); for (const kind of ['Chorus', 'Limiter', 'Gate']) expect(capabilities.routing).toContain(kind);
    const parameter = (id: string, value: number, min: number, max: number) => ({ id, name: id, value, defaultValue: value, min, max, automatable: true });
    const device = { ...entityBase('device'), trackId: track.id, name: 'Chorus', format: 'builtin', builtinKind: 'chorus', bypassed: false, degraded: false, latencySamples: 0, parameters: { rate: parameter('rate', 0.8, 0.01, 10), depth: parameter('depth', 0.35, 0, 1), mix: parameter('mix', 0, 0, 1) } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Modulated test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add dry phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const lanes = Object.entries({ rate: (1.5 - 0.01) / 9.99, depth: 1, mix: 0.5 }).map(([parameterId, value]) => { const point = { ...entityBase('point'), tick: 0, value, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; });
    expect(await apply('Automate Chorus', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const modulated = await measure(); expect(modulated.tracks[track.id].rmsL).toBeGreaterThan(0); expect(modulated.tracks[track.id]).not.toEqual(baseline.tracks[track.id]); expect(modulated.tracks[track.id].rmsL).not.toBe(modulated.tracks[track.id].rmsR);
    const editLane = (lane: typeof lanes[number], value: number) => apply('Edit Chorus automation', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    for (const lane of lanes) { const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: lane.target.parameterId } }); expect(lock.acquired).toBe(true); try { expect(await editLane(lane, 0.25), lane.target.parameterId).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'rate')!, (4.25 - 0.01) / 9.99)).toMatchObject({ status: 'committed' }); const faster = await measure(); expect(faster.tracks[track.id]).not.toEqual(modulated.tracks[track.id]);
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'depth')!, 0)).toMatchObject({ status: 'committed' }); const fixed = await measure(); expect(fixed.tracks[track.id]).not.toEqual(faster.tracks[track.id]);
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'mix')!, 0)).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(fixed.tracks[track.id]);
  });

  it('authors Reverb automation with measured reflections, three parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'Reverb automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { reverb: string; routing: string }; expect(capabilities.reverb).toContain('expectedDeviceRevision'); expect(capabilities.reverb).toContain('prime-sample'); for (const kind of ['Reverb', 'Limiter', 'Gate']) expect(capabilities.routing).toContain(kind);
    const parameter = (id: string, value: number, min: number, max: number) => ({ id, name: id, value, defaultValue: value, min, max, automatable: true });
    const device = { ...entityBase('device'), trackId: track.id, name: 'Reverb', format: 'builtin', builtinKind: 'reverb', bypassed: false, degraded: false, latencySamples: 0, parameters: { size: parameter('size', 0.55, 0, 1), decay: parameter('decay', 2.2, 0.1, 20), mix: parameter('mix', 0, 0, 1) } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Reverb test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add dry phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const lanes = Object.entries({ size: 0, decay: 1, mix: 0.5 }).map(([parameterId, value]) => { const point = { ...entityBase('point'), tick: 0, value, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; });
    expect(await apply('Automate Reverb', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const reverberant = await measure(); expect(reverberant.tracks[track.id].rmsL).toBeGreaterThan(0); expect(reverberant.tracks[track.id]).not.toEqual(baseline.tracks[track.id]); expect(reverberant.tracks[track.id].rmsL).not.toBe(reverberant.tracks[track.id].rmsR);
    const editLane = (lane: typeof lanes[number], value: number) => apply('Edit Reverb automation', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    for (const lane of lanes) { const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: lane.target.parameterId } }); expect(lock.acquired).toBe(true); try { expect(await editLane(lane, 0.25), lane.target.parameterId).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'size')!, 1)).toMatchObject({ status: 'committed' }); const larger = await measure(); expect(larger.tracks[track.id]).not.toEqual(reverberant.tracks[track.id]);
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'decay')!, 0)).toMatchObject({ status: 'committed' }); const short = await measure(); expect(short.tracks[track.id]).not.toEqual(larger.tracks[track.id]);
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'mix')!, 0)).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(short.tracks[track.id]);
  });

  it('authors legacy SoundFont gain automation with measured attenuation, locks, persistence and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true);
      return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await call('session_manage', { action: 'join', name: 'SoundFont automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { soundfont: string; routing: string }; expect(capabilities.soundfont).toContain('expectedDeviceRevision'); expect(capabilities.soundfont).toContain('0 dB'); expect(capabilities.routing).toContain('SoundFont gain');
    const device = { ...entityBase('device'), trackId: track.id, name: 'SoundFont', format: 'builtin', builtinKind: 'soundfont', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, soundfont: { source: 'generaluser-gs-2.0.3', bank: 0, program: 0 } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 1920, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'SoundFont test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations });
    const observe = async () => (await call('project_observe', {})).project as AIMuseProject;
    const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add SoundFont phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure(); expect(baseline.tracks[track.id].rmsL).toBeGreaterThan(0.001);
    const point = { ...entityBase('point'), tick: 0, value: 0.6, curve: 'hold' }; const lane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: false };
    expect(await apply('Automate SoundFont', [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 }])).toMatchObject({ status: 'committed' }); const quiet = await measure(); expect(quiet.tracks[track.id].rmsL / baseline.tracks[track.id].rmsL).toBeCloseTo(10 ** (-12 / 20), 6); expect((await observe()).devices[device.id]).toMatchObject({ revision: 0, parameters: {} }); expect(Object.keys((await observe()).devices[device.id].parameters)).toEqual([]);
    const editPoint = () => apply('Edit SoundFont curve', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.8 }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: 'gain' } }); expect(lock.acquired).toBe(true);
    try { expect(await editPoint()).toMatchObject({ status: 'locked' }); expect(await apply('Locked static gain', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -6, expectedRevision: 0 }])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); }
    expect(await editPoint()).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(quiet.tracks[track.id]);
    expect(await apply('Materialize SoundFont gain', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -6, expectedRevision: 0 }])).toMatchObject({ status: 'committed' }); expect((await observe()).devices[device.id]).toMatchObject({ revision: 1, parameters: { gain: { value: -6, min: -48, max: 12, automatable: true } } }); expect((await measure()).tracks[track.id]).toEqual(quiet.tracks[track.id]);
    const now = Date.now(); await authority.install({ version: 1, id: 'soundfont-save', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), maxRuntimeMinutes: 5, readRoots: [], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false });
    const saved = await call('project_manage', { action: 'save', projectId: project.id, path: join(root, 'soundfont-automation') }); const persisted = JSON.parse(await readFile(join(String(saved.projectPath), 'project.json'), 'utf8')) as AIMuseProject;
    expect(persisted.devices[device.id].parameters.gain.value).toBe(-6); expect(persisted.automationLanes[lane.id].points[point.id].value).toBe(0.6);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect(Object.keys((await observe()).devices[device.id].parameters)).toEqual([]); expect((await measure()).tracks[track.id]).toEqual(quiet.tracks[track.id]);
  });

  it('authors Sampler automation with audible envelopes, three parameter locks and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    await call('session_manage', { action: 'join', name: 'Sampler automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { sampler: string; routing: string }; expect(capabilities.sampler).toContain('expectedDeviceRevision'); expect(capabilities.sampler).toContain('progress'); expect(capabilities.routing).toContain('Sampler gain/attack/release');
    const bytes = encodeFloat32Wav([new Float32Array(128).fill(0.5)], 48000); const path = join(root, 'sampler.wav'); await writeFile(path, bytes); const now = Date.now(); await authority.install({ version: 1, id: 'sampler-import', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), maxRuntimeMinutes: 5, readRoots: [root], writeRoots: [], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false }); const imported = await call('media_manage', { action: 'import', projectId: project.id, paths: [path] }); expect(imported.warnings).toEqual([]); const asset = (imported.imported as Array<{ asset: MediaAsset }>)[0].asset;
    const device = { ...entityBase('device'), trackId: track.id, name: 'Sampler', format: 'builtin', builtinKind: 'sampler', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, sampler: { assetId: asset.id, rootNote: 60, loopEnabled: true } };
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 480, pitch: 60, velocity: 1, releaseVelocity: 0.5, channel: 0, probability: 1 }; const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Sampler test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations }); const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    const added = await apply('Add Sampler phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }]); expect(added, JSON.stringify(added)).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const lanes = Object.entries({ gain: 0.6, attack: 0.001, release: 0.02 }).map(([parameterId, value]) => { const point = { ...entityBase('point'), tick: 0, value, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true }; });
    expect(await apply('Automate Sampler', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const quiet = await measure(); expect(quiet.tracks[track.id].rmsL / baseline.tracks[track.id].rmsL).toBeCloseTo(10 ** (-12 / 20), 6);
    const editLane = (lane: typeof lanes[number], value: number) => apply('Edit Sampler envelope', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value }, expectedRevision: 0, expectedDeviceRevision: 0 }]);
    for (const lane of lanes) { const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: lane.target.parameterId } }); expect(lock.acquired).toBe(true); try { expect(await editLane(lane, 0.25), lane.target.parameterId).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'attack')!, 0.2)).toMatchObject({ status: 'committed' }); const slowAttack = await measure(); expect(slowAttack.tracks[track.id].peakL).toBeCloseTo(quiet.tracks[track.id].peakL / 4, 6);
    expect(await editLane(lanes.find(lane => lane.target.parameterId === 'release')!, 0.1)).toMatchObject({ status: 'committed' }); const longRelease = await measure(); expect(longRelease.tracks[track.id].rmsL).toBeGreaterThan(slowAttack.tracks[track.id].rmsL * 1.5);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(slowAttack.tracks[track.id]); const observed = (await call('project_observe', {})).project as AIMuseProject; expect(observed.devices[device.id].revision).toBe(0); expect(observed.devices[device.id].parameters).toEqual({});
  });

  it('authors Drum Rack gain automation with retained pads, public imports, locks and undo', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    await call('session_manage', { action: 'join', name: 'Drum automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]]; const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { drumRack: string; routing: string }; expect(capabilities.drumRack).toContain('expectedDeviceRevision'); expect(capabilities.drumRack).toContain('pad gain'); expect(capabilities.routing).toContain('Drum Rack gain');
    const paths = [join(root, 'kick.wav'), join(root, 'snare.wav')]; for (const [index, path] of paths.entries()) await writeFile(path, encodeFloat32Wav([new Float32Array(19200).fill(index ? 0.2 : 0.1)], 48000)); const now = Date.now(); await authority.install({ version: 1, id: 'drum-import', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), maxRuntimeMinutes: 5, readRoots: [root], writeRoots: [], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false }); const imported = await call('media_manage', { action: 'import', projectId: project.id, paths }); expect(imported.warnings).toEqual([]); const assets = (imported.imported as Array<{ asset: MediaAsset }>).map(value => value.asset);
    const pads = assets.map((asset, index) => ({ note: index ? 38 : 36, assetId: asset.id, gainDb: index ? -12 : 6 })); const device = { ...entityBase('device'), trackId: track.id, name: 'Drum Rack', format: 'builtin', builtinKind: 'drum-rack', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, drumRack: { pads } };
    const notes = pads.map((pad, index) => ({ ...entityBase('note'), startTick: index * 960, durationTicks: 1, pitch: pad.note, velocity: 1, releaseVelocity: 0.5, channel: 0, probability: 1 })); const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Drum test phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: Object.fromEntries(notes.map(note => [note.id, note])), noteOrder: notes.map(note => note.id), controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations }); const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add drum phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure(); expect(baseline.tracks[track.id].rmsL).toBeGreaterThan(0.05);
    const point = { ...entityBase('point'), tick: 0, value: 0.6, curve: 'hold' }; const lane = { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId: 'gain' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: false }; expect(await apply('Automate rack gain', [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 }])).toMatchObject({ status: 'committed' }); const quiet = await measure(); expect(quiet.tracks[track.id].rmsL / baseline.tracks[track.id].rmsL).toBeCloseTo(10 ** (-12 / 20), 6); expect((await observe()).devices[device.id]).toMatchObject({ revision: 0, drumRack: { pads } }); expect((await observe()).devices[device.id].parameters).toEqual({});
    const editPoint = () => apply('Raise rack curve', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...point, value: 0.8 }, expectedRevision: 0, expectedDeviceRevision: 0 }]); const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: 'gain' } }); expect(lock.acquired).toBe(true);
    try { expect(await editPoint()).toMatchObject({ status: 'locked' }); expect(await apply('Locked static rack gain', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -6, expectedRevision: 0 }])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); }
    expect(await editPoint()).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(quiet.tracks[track.id]);
    expect(await apply('Set static rack gain', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'gain', value: -6, expectedRevision: 0 }])).toMatchObject({ status: 'committed' }); expect((await observe()).devices[device.id]).toMatchObject({ revision: 1, parameters: { gain: { value: -6 } }, drumRack: { pads } }); expect((await measure()).tracks[track.id]).toEqual(quiet.tracks[track.id]); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).devices[device.id].parameters).toEqual({});
  });

  it('authors Muse Synth filter automation with audible control, parameter locks, revision guards and undo', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    await call('session_manage', { action: 'join', name: 'Synth automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]]; const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { synth: string; routing: string }; expect(capabilities.synth).toContain('expectedDeviceRevision'); expect(capabilities.routing).toContain('Muse Synth cutoff/resonance');
    const device = makeBuiltinDevice(track.id, 'subtractive-synth'); const note = { ...entityBase('note'), startTick: 0, durationTicks: 3840, pitch: 69, velocity: 0.5, releaseVelocity: 0.5, channel: 0, probability: 1 }; const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Synth filter phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations }); const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add synth phrase', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure(); expect(baseline.tracks[track.id].rmsL).toBeGreaterThan(0.03);
    const lanes = ['cutoff', 'resonance'].map(parameterId => { const point = { ...entityBase('point'), tick: 0, value: 0, curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: false }; });
    expect(await apply('Automate synth filter', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: 0 })))).toMatchObject({ status: 'committed' }); const quiet = await measure(); expect(quiet.tracks[track.id].rmsL).toBeLessThan(baseline.tracks[track.id].rmsL * 0.01); expect((await observe()).devices[device.id]).toEqual({ ...device, createdBy: expect.any(String), updatedBy: expect.any(String), createdAt: expect.any(String), updatedAt: expect.any(String) });
    const editLane = (index: number, value: number, expectedDeviceRevision = 0) => { const lane = lanes[index]; return apply('Edit synth filter curve', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value }, expectedRevision: 0, expectedDeviceRevision }]); };
    for (const [index, parameterId] of ['cutoff', 'resonance'].entries()) { const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId } }); expect(lock.acquired).toBe(true); try { expect(await editLane(index, 0.5)).toMatchObject({ status: 'locked' }); expect(await apply('Locked static filter', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId, value: parameterId === 'cutoff' ? 440 : 0.8, expectedRevision: 0 }])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await editLane(0, 420 / 19980)).toMatchObject({ status: 'committed' }); const damped = await measure(); expect(damped.tracks[track.id].rmsL).toBeGreaterThan(quiet.tracks[track.id].rmsL * 100); expect(await editLane(1, 1)).toMatchObject({ status: 'committed' }); const resonant = await measure(); expect(resonant.tracks[track.id].rmsL).toBeGreaterThan(damped.tracks[track.id].rmsL * 15);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(damped.tracks[track.id]);
    expect(await apply('Change static synth cutoff', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'cutoff', value: 1000, expectedRevision: 0 }])).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(damped.tracks[track.id]);
    const observed = await observe(); const resonanceLane = observed.automationLanes[lanes[1].id]; const stale = await apply('Stale synth context', [{ kind: 'automation.point.upsert', laneId: resonanceLane.id, point: { ...resonanceLane.points[resonanceLane.pointOrder[0]], value: 0.5 }, expectedRevision: resonanceLane.revision, expectedDeviceRevision: 0 }]); expect(stale).toMatchObject({ status: 'conflict' }); expect((await observe()).devices[device.id].parameters.cutoff.value).toBe(1000);
    const before = await observe(); const now = Date.now(); await authority.install({ version: 1, id: 'synth-save', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(), maxRuntimeMinutes: 5, readRoots: [], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false }); const saved = await call('project_manage', { action: 'save', projectId: project.id, path: join(root, 'Synth automation') }); const stored = JSON.parse(await readFile(join(saved.projectPath as string, 'project.json'), 'utf8')) as AIMuseProject; expect(stored.devices[device.id].parameters).toEqual(before.devices[device.id].parameters); expect(stored.automationLanes).toEqual(before.automationLanes);
  });

  it('authors Muse Synth ADSR automation with explicit legacy opt-in, locks, measurements and undo', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    await call('session_manage', { action: 'join', name: 'Envelope automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]]; expect(JSON.stringify(await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'device.parameter.set' }))).toContain('enableAutomation'); const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { synth: string }; expect(capabilities.synth).toContain('ADSR'); expect(capabilities.synth).toContain('enableAutomation');
    const device = makeBuiltinDevice(track.id, 'subtractive-synth'); device.parameters.attack.value = 0; device.parameters.decay.automatable = false; device.parameters.sustain.automatable = false; const note = { ...entityBase('note'), startTick: 0, durationTicks: 960, pitch: 69, velocity: 0.5, releaseVelocity: 0.5, channel: 0, probability: 1 }; const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Synth ADSR phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations }); const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add legacy synth', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const enable = () => apply('Enable legacy ADSR automation', ['decay', 'sustain'].map((parameterId, index) => ({ kind: 'device.parameter.set', deviceId: device.id, parameterId, value: device.parameters[parameterId].value, enableAutomation: true, expectedRevision: index })));
    const optInLock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: 'sustain' } }); try { expect(await enable()).toMatchObject({ status: 'locked' }); expect((await observe()).devices[device.id].parameters.decay.automatable).toBe(false); } finally { projects.releaseLock(optInLock.lockId!); }
    expect(await enable()).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).devices[device.id].parameters.sustain.automatable).toBe(false); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); const deviceRevision = (await observe()).devices[device.id].revision;
    const lanes = ['attack', 'decay', 'sustain', 'release'].map((parameterId, index) => { const point = { ...entityBase('point'), tick: 0, value: [0, 0, 0.25, 0.04][index], curve: 'hold' }; return { ...entityBase('lane'), trackId: track.id, target: { kind: 'device', deviceId: device.id, parameterId }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: false }; }); expect(await apply('Automate ADSR', lanes.map(lane => ({ kind: 'automation.lane.add', lane, expectedDeviceRevision: deviceRevision })))).toMatchObject({ status: 'committed' }); const quiet = await measure(); expect(quiet.tracks[track.id].rmsL / baseline.tracks[track.id].rmsL).toBeCloseTo(0.25, 6);
    const edit = (index: number) => { const lane = lanes[index]; return apply('Edit envelope curve', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value: 0.5 }, expectedRevision: 0, expectedDeviceRevision: deviceRevision }]); };
    for (const [index, lane] of lanes.entries()) { const parameterId = lane.target.parameterId; const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId } }); try { expect(await edit(index)).toMatchObject({ status: 'locked' }); expect(await apply('Locked static envelope', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId, value: 0.3, enableAutomation: true, expectedRevision: deviceRevision }])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); } }
    expect(await edit(2)).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id].rmsL / quiet.tracks[track.id].rmsL).toBeCloseTo(2, 6); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(quiet.tracks[track.id]);
    expect(await edit(3)).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id].rmsL).toBeGreaterThan(quiet.tracks[track.id].rmsL * 1.1); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(quiet.tracks[track.id]);
    const before = await observe(); const now = Date.now(); await authority.install({ version: 1, id: 'adsr-save', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(), maxRuntimeMinutes: 5, readRoots: [], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false }); const saved = await call('project_manage', { action: 'save', projectId: project.id, path: join(root, 'ADSR automation') }); const stored = JSON.parse(await readFile(join(saved.projectPath as string, 'project.json'), 'utf8')) as AIMuseProject; expect(stored.devices[device.id].parameters).toEqual(before.devices[device.id].parameters); expect(stored.automationLanes).toEqual(before.automationLanes);
  });

  it('authors Muse Synth waveform automation with legacy opt-in, locks, audible measurements and guarded undo', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    await call('session_manage', { action: 'join', name: 'Shape automation composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const track = project.tracks[project.trackOrder[0]];
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { synth: string }; expect(capabilities.synth).toContain('nearest legal integer shape'); expect(capabilities.synth).toContain('Enable waveform automation'); expect(JSON.stringify(await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'device.parameter.set' }))).toContain('enableAutomation');
    const device = makeBuiltinDevice(track.id, 'subtractive-synth'); device.parameters.waveform.automatable = false; device.parameters.attack.value = 0;
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 1920, pitch: 69, velocity: 0.5, releaseVelocity: 0.5, channel: 0, probability: 1 }; const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Shape phrase', trackId: track.id, color: track.color, startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations }); const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add old synth', [{ kind: 'device.add', device }, { kind: 'clip.add', clip }])).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const enable = () => apply('Enable waveform automation', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value: 0, enableAutomation: true, expectedRevision: 0 }]);
    const optInLock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: 'waveform' } }); try { expect(await enable()).toMatchObject({ status: 'locked' }); expect((await observe()).devices[device.id].parameters.waveform.automatable).toBe(false); } finally { projects.releaseLock(optInLock.lockId!); }
    expect(await enable()).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(baseline.tracks[track.id]); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).devices[device.id].parameters.waveform.automatable).toBe(false); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' });
    const observed = await observe(); const revision = observed.devices[device.id].revision; const lane = makeDeviceAutomation(observed, track.id, { kind: 'device', deviceId: device.id, parameterId: 'waveform' }); lane.points[lane.pointOrder[0]].value = 1;
    expect(await apply('Automate square', [{ kind: 'automation.lane.add', lane, expectedDeviceRevision: revision }])).toMatchObject({ status: 'committed' }); const square = await measure(); expect(square.tracks[track.id].rmsL).toBeGreaterThan(baseline.tracks[track.id].rmsL * 1.1);
    const edit = () => apply('Automate saw', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value: 0.5 }, expectedRevision: 0, expectedDeviceRevision: revision }]);
    const lock = projects.acquireLock({ projectId: project.id, parameter: { deviceId: device.id, parameterId: 'waveform' } }); try { expect(await edit()).toMatchObject({ status: 'locked' }); expect(await apply('Locked shape', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value: 1, enableAutomation: true, expectedRevision: revision }])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); }
    expect(await edit()).toMatchObject({ status: 'committed' }); const saw = await measure(); expect(saw.tracks[track.id].rmsL).toBeLessThan(square.tracks[track.id].rmsL * 0.8); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[track.id]).toEqual(square.tracks[track.id]);
    expect(await apply('Peer static shape', [{ kind: 'device.parameter.set', deviceId: device.id, parameterId: 'waveform', value: 1, expectedRevision: revision }])).toMatchObject({ status: 'committed' }); expect(await apply('Stale waveform lane', [{ kind: 'automation.point.upsert', laneId: lane.id, point: { ...lane.points[lane.pointOrder[0]], value: 0 }, expectedDeviceRevision: revision }])).toMatchObject({ status: 'conflict' }); expect((await measure()).tracks[track.id]).toEqual(square.tracks[track.id]);
    const before = await observe(); const now = Date.now(); await authority.install({ version: 1, id: 'waveform-save', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(), maxRuntimeMinutes: 5, readRoots: [], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false }); const saved = await call('project_manage', { action: 'save', projectId: project.id, path: join(root, 'Shape automation') }); const stored = JSON.parse(await readFile(join(saved.projectPath as string, 'project.json'), 'utf8')) as AIMuseProject; expect(stored.devices[device.id].parameters).toEqual(before.devices[device.id].parameters); expect(stored.automationLanes).toEqual(before.automationLanes);
  });

  it('guards device chain additions and moves through schema discovery, destination locks and history', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; }; await call('session_manage', { action: 'join', name: 'Device chain guard' });
    const project = (await call('project_observe', {})).project as AIMuseProject; const trackId = project.trackOrder[0]; const a = makeBuiltinDevice(trackId, 'utility'); const b = makeBuiltinDevice(trackId, 'eq'); const c = makeBuiltinDevice(trackId, 'delay'); const proposed = makeBuiltinDevice(trackId, 'reverb');
    const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Device order guard', operations });
    for (const operationKind of ['device.add', 'device.move']) expect(JSON.stringify(await call('aimuse_help', { topic: 'operation-schemas', operationKind }))).toContain('expectedDestinationOrder');
    expect(await apply([a, b, c].map(device => ({ kind: 'device.add', device })))).toMatchObject({ status: 'committed' }); const captured = [...(await observe()).tracks[trackId].deviceIds]; expect(await apply([{ kind: 'device.move', deviceId: c.id, trackId, index: 0, expectedRevision: 0 }])).toMatchObject({ status: 'committed' }); const before = await observe(); expect(before.devices[b.id].revision).toBe(0);
    const add = { kind: 'device.add', device: proposed, index: 1, expectedDestinationOrder: captured }; const move = { kind: 'device.move', deviceId: b.id, trackId, index: 0, expectedDestinationOrder: captured };
    for (const operation of [add, move]) { expect(await apply([operation])).toMatchObject({ status: 'conflict', conflict: { retryable: true } }); const held = projects.acquireLock({ projectId: project.id, entityIds: [trackId] }); expect(held.acquired).toBe(true); try { expect(await apply([operation])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(held.lockId!); } }
    expect((await observe()).devices).toEqual(before.devices); expect(await apply([{ ...add, expectedDestinationOrder: before.tracks[trackId].deviceIds }])).toMatchObject({ status: 'committed' }); const added = await observe(); expect(added.tracks[trackId].deviceIds).toEqual([c.id, proposed.id, a.id, b.id]); expect(added.tracks[trackId].revision).toBe(before.tracks[trackId].revision);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).devices[proposed.id]).toBeUndefined(); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' });
    const current = await observe(); expect(await apply([{ ...move, expectedRevision: current.devices[b.id].revision, expectedDestinationOrder: current.tracks[trackId].deviceIds }])).toMatchObject({ status: 'committed' }); expect((await observe()).tracks[trackId].deviceIds).toEqual([b.id, c.id, proposed.id, a.id]); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).tracks[trackId].deviceIds).toEqual(current.tracks[trackId].deviceIds); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).tracks[trackId].deviceIds).toEqual([b.id, c.id, proposed.id, a.id]);
  });

  it('guards track creation order through authenticated schema discovery, folder locks and compound history', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; }; await call('session_manage', { action: 'join', name: 'Hierarchy creation' }); const project = (await call('project_observe', {})).project as AIMuseProject; const folder = createTrack('folder', 'Band', '#abc'); const peer = createTrack('audio', 'Peer', '#abc'); const track = createTrack('instrument', 'New', '#abc'); const device = makeBuiltinDevice(track.id, 'soundfont'); const clip = makeMidiClip(track.id, 0);
    const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Creation read guard', operations }); expect(JSON.stringify(await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'track.add' }))).toContain('expectedDestinationOrder'); expect(await apply([{ kind: 'track.add', track: folder }, { kind: 'track.add', track: peer, parentId: folder.id }])).toMatchObject({ status: 'committed' });
    const add = { kind: 'track.add', track, parentId: folder.id, expectedDestinationOrder: [] }; const operations = [add, { kind: 'device.add', device }, { kind: 'clip.add', clip }]; const before = await observe(); expect(await apply(operations)).toMatchObject({ status: 'conflict' }); expect((await observe()).tracks).toEqual(before.tracks); const held = projects.acquireLock({ projectId: project.id, entityIds: [folder.id] }); expect(held.acquired).toBe(true); try { expect(await apply(operations)).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(held.lockId!); }
    expect(await apply([{ ...add, expectedDestinationOrder: [peer.id] }, ...operations.slice(1)])).toMatchObject({ status: 'committed' }); const committed = await observe(); expect(committed.tracks[folder.id]).toMatchObject({ revision: 0, childTrackIds: [peer.id, track.id] }); expect(committed.tracks[track.id]).toMatchObject({ deviceIds: [device.id], clipIds: [clip.id] }); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); const undone = await observe(); expect(undone.tracks[track.id]).toBeUndefined(); expect(undone.devices[device.id]).toBeUndefined(); expect(undone.clips[clip.id]).toBeUndefined(); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).tracks[folder.id].childTrackIds).toEqual([peer.id, track.id]);
  });

  it('guards track destination order through authenticated operations, folder locks and history', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    await call('session_manage', { action: 'join', name: 'Hierarchy composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const trackId = project.trackOrder[0]; const folder = createTrack('folder', 'Band', '#abc'); const sibling = createTrack('audio', 'New sibling', '#abc');
    const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Hierarchy guards', operations });
    expect(JSON.stringify(await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'track.move' }))).toContain('expectedDestinationOrder'); expect(await apply([{ kind: 'track.add', track: folder }, { kind: 'track.add', track: sibling, parentId: folder.id }])).toMatchObject({ status: 'committed' });
    const move = { kind: 'track.move', trackId, parentId: folder.id, index: 1, expectedRevision: 0, expectedDestinationOrder: [] }; const before = await observe(); expect(await apply([move])).toMatchObject({ status: 'conflict' }); expect((await observe()).trackOrder).toEqual(before.trackOrder);
    const held = projects.acquireLock({ projectId: project.id, entityIds: [folder.id] }); expect(held.acquired).toBe(true); try { expect(await apply([move])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(held.lockId!); }
    expect(await apply([{ ...move, expectedDestinationOrder: [sibling.id] }])).toMatchObject({ status: 'committed' }); const moved = await observe(); expect(moved.tracks[trackId].parentId).toBe(folder.id); expect(moved.tracks[folder.id]).toMatchObject({ revision: 0, childTrackIds: [sibling.id, trackId] });
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); const undone = await observe(); expect(undone.trackOrder).toEqual(before.trackOrder); expect(undone.tracks[folder.id].childTrackIds).toEqual([sibling.id]);
    expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).tracks[folder.id].childTrackIds).toEqual([sibling.id, trackId]);
  });

  it('guards Compressor key source and destination reads through authenticated sidechain operations', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    await call('session_manage', { action: 'join', name: 'Key controls' }); const project = (await call('project_observe', {})).project as AIMuseProject; const device = makeBuiltinDevice(project.trackOrder[0], 'compressor'); const source = createTrack('audio', 'Key read', '#abc');
    const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Key read guards', operations });
    const schema = JSON.stringify(await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'sidechain.upsert' })); const help = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { compressor: string }; expect(help.compressor).toContain('Inspector key controls'); expect(help.compressor).toContain('expectedSourceTrackRevision'); expect(schema).toContain('expectedSourceTrackRevision'); expect(schema).toContain('expectedDeviceRevision'); expect(JSON.stringify(await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'sidechain.delete' }))).toContain('expectedDeviceRevision');
    expect(await apply([{ kind: 'track.add', track: source }, { kind: 'device.add', device }, { kind: 'track.update', trackId: source.id, changes: { pan: 0.5 }, expectedRevision: 0 }])).toMatchObject({ status: 'committed' });
    const route = { ...entityBase('sidechain'), sourceTrackId: source.id, destinationDeviceId: device.id, busIndex: 0, enabled: true }; const stale = { kind: 'sidechain.upsert', route, expectedDeviceRevision: 0, expectedSourceTrackRevision: 0 };
    const before = await observe(); expect(await apply([stale])).toMatchObject({ status: 'conflict' }); expect((await observe()).sidechains).toEqual(before.sidechains);
    const lock = projects.acquireLock({ projectId: project.id, entityIds: [device.id] }); expect(lock.acquired).toBe(true); try { expect(await apply([stale])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); }
    expect(await apply([{ ...stale, expectedSourceTrackRevision: 1 }])).toMatchObject({ status: 'committed' }); const installed = await observe(); expect(installed.devices[device.id].revision).toBe(0); expect(installed.tracks[source.id].revision).toBe(1);
    expect(await apply([{ kind: 'device.update', deviceId: device.id, changes: { bypassed: true }, expectedRevision: 0 }])).toMatchObject({ status: 'committed' });
    expect(await apply([{ kind: 'sidechain.delete', routeId: route.id, expectedRevision: 0, expectedDeviceRevision: 0 }])).toMatchObject({ status: 'conflict' }); expect((await observe()).sidechains[route.id]).toEqual(installed.sidechains[route.id]);
    expect(await apply([{ kind: 'sidechain.delete', routeId: route.id, expectedRevision: 0, expectedDeviceRevision: 1 }])).toMatchObject({ status: 'committed' }); const removed = await observe(); expect(await apply([{ ...stale, expectedRevision: 0, expectedDeviceRevision: 1, expectedSourceTrackRevision: 1 }])).toMatchObject({ status: 'conflict' }); expect((await observe()).sidechains).toEqual(removed.sidechains);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).sidechains[route.id]).toMatchObject({ enabled: true, busIndex: 0 });
  });

  it('authors rendered Compressor sidechains through authenticated routing with locks, measurements, revisions and history', async () => {
    const { sessionId } = await initialize(); const call = async (name: string, args: Record<string, unknown>) => { const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId); expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError, JSON.stringify(response.message?.result)).not.toBe(true); return (response.message!.result!.structuredContent as { data: Record<string, unknown> }).data; };
    await call('session_manage', { action: 'join', name: 'Sidechain composer' }); const project = (await call('project_observe', {})).project as AIMuseProject; const target = project.tracks[project.trackOrder[0]]; const key = createTrack('instrument', 'Key', '#abcdef');
    const capabilities = (await call('aimuse_help', { topic: 'rendering' })).capabilities as { compressor: string }; expect(capabilities.compressor).toContain('busIndex 0'); expect(capabilities.compressor).toContain('without entering the program mix'); expect(JSON.stringify(await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'sidechain.upsert' }))).toContain('destinationDeviceId');
    const device = makeBuiltinDevice(target.id, 'compressor'); device.parameters.threshold.value = -42; device.parameters.attack.value = 0.001;
    const phrase = (trackId: string, velocity: number): MidiClip => { const note = { ...entityBase('note'), startTick: 0, durationTicks: 1920, pitch: 69, velocity, releaseVelocity: 0.5, channel: 0, probability: 1 }; return { ...entityBase('clip'), kind: 'midi', name: 'Sidechain phrase', trackId, color: '#abcdef', startTick: 0, durationTicks: 3840, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] }; };
    const apply = (label: string, operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label, operations }); const observe = async () => (await call('project_observe', {})).project as AIMuseProject; const measure = async () => await call('media_manage', { action: 'measure-mix', projectId: project.id }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(await apply('Add compressor and key phrase', [{ kind: 'track.add', track: key }, { kind: 'device.add', device }, { kind: 'clip.add', clip: phrase(target.id, 0.04) }, { kind: 'clip.add', clip: phrase(key.id, 1) }])).toMatchObject({ status: 'committed' }); const baseline = await measure();
    const route = { ...entityBase('sidechain'), sourceTrackId: key.id, destinationDeviceId: device.id, busIndex: 0, enabled: true }; const add = () => apply('Add external Compressor key', [{ kind: 'sidechain.upsert', route }]);
    const deviceLock = projects.acquireLock({ projectId: project.id, entityIds: [device.id] }); expect(deviceLock.acquired).toBe(true); try { expect(await add()).toMatchObject({ status: 'locked' }); expect((await observe()).sidechains[route.id]).toBeUndefined(); } finally { projects.releaseLock(deviceLock.lockId!); }
    expect(await add()).toMatchObject({ status: 'committed' }); const compressed = await measure(); expect(compressed.tracks[target.id].rmsL).toBeLessThan(baseline.tracks[target.id].rmsL * 0.5); expect(compressed.tracks[key.id]).toEqual(baseline.tracks[key.id]);
    expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[target.id]).toEqual(baseline.tracks[target.id]); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await measure()).tracks[target.id]).toEqual(compressed.tracks[target.id]);
    const current = (await observe()).sidechains[route.id]; const lock = projects.acquireLock({ projectId: project.id, entityIds: [route.id] }); try { expect(await apply('Disable locked key', [{ kind: 'sidechain.upsert', route: { ...current, enabled: false }, expectedRevision: current.revision }])).toMatchObject({ status: 'locked' }); } finally { projects.releaseLock(lock.lockId!); }
    expect(await apply('Disable key', [{ kind: 'sidechain.upsert', route: { ...current, enabled: false }, expectedRevision: current.revision }])).toMatchObject({ status: 'committed' }); const disabled = await observe(); expect(await apply('Stale key update', [{ kind: 'sidechain.upsert', route: current, expectedRevision: current.revision }])).toMatchObject({ status: 'conflict' }); expect((await observe()).sidechains).toEqual(disabled.sidechains); expect((await measure()).tracks[target.id]).toEqual(baseline.tracks[target.id]);
    expect(await apply('Delete disabled key', [{ kind: 'sidechain.delete', routeId: route.id, expectedRevision: disabled.sidechains[route.id].revision }])).toMatchObject({ status: 'committed' }); expect((await observe()).sidechains[route.id]).toBeUndefined(); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await observe()).sidechains[route.id].enabled).toBe(false);
    const before = await observe(); const now = Date.now(); await authority.install({ version: 1, id: 'sidechain-save', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(), maxRuntimeMinutes: 5, readRoots: [], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false }); const saved = await call('project_manage', { action: 'save', projectId: project.id, path: join(root, 'Sidechain routing') }); const stored = JSON.parse(await readFile(join(saved.projectPath as string, 'project.json'), 'utf8')) as AIMuseProject; expect(stored.sidechains).toEqual(before.sidechains);
  });

  it('rejects deleted tempo and meter targets through authenticated guarded upserts without recreating them', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: arguments_ } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message?.result as { structuredContent: { data: Record<string, unknown> } }).structuredContent.data;
    };
    await call('session_manage', { action: 'join', name: 'Guarded map author' }); const project = (await call('project_observe', {})).project as AIMuseProject;
    const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('guarded-map'), label: 'Guard map events', commitMode: 'direct', operations }); const read = async () => (await call('project_observe', { projectId: project.id })).project as AIMuseProject;
    const tempoEvent = { ...entityBase('tempo'), tick: 1920, bpm: 140, curve: 'linear' }; const meterEvent = { ...entityBase('meter'), tick: 1920, numerator: 6, denominator: 8 };
    expect(await apply([{ kind: 'tempo.upsert', event: tempoEvent }, { kind: 'meter.upsert', event: meterEvent }])).toMatchObject({ status: 'committed' }); expect(await apply([{ kind: 'tempo.delete', eventId: tempoEvent.id, expectedRevision: 0 }, { kind: 'meter.delete', eventId: meterEvent.id, expectedRevision: 0 }])).toMatchObject({ status: 'committed' }); const before = await read();
    for (const operation of [{ kind: 'tempo.upsert', event: tempoEvent, expectedRevision: 0 }, { kind: 'meter.upsert', event: meterEvent, expectedRevision: 0 }]) { expect(await apply([{ kind: 'track.update', trackId: before.trackOrder[0], changes: { gainDb: -9 }, expectedRevision: before.tracks[before.trackOrder[0]].revision }, operation])).toMatchObject({ status: 'conflict' }); const rejected = await read(); expect(rejected.revision).toBe(before.revision); expect(rejected.tracks).toEqual(before.tracks); expect(rejected.tempoEvents[tempoEvent.id]).toBeUndefined(); expect(rejected.timeSignatureEvents[meterEvent.id]).toBeUndefined(); }
    expect(await apply([{ kind: 'tempo.upsert', event: tempoEvent }, { kind: 'meter.upsert', event: meterEvent }])).toMatchObject({ status: 'committed' }); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).tempoEvents[tempoEvent.id]).toBeUndefined(); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); const final = await read(); expect(final.tempoEvents[tempoEvent.id]).toMatchObject({ bpm: 140, curve: 'linear' }); expect(final.timeSignatureEvents[meterEvent.id]).toMatchObject({ numerator: 6, denominator: 8 }); expect(JSON.stringify(await call('aimuse_help', { topic: 'composition' }))).toContain('requires the event to still exist');
  });

  it('rejects a deleted send through authenticated guarded upserts and retains deliberate insertion history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: arguments_ } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message?.result as { structuredContent: { data: Record<string, unknown> } }).structuredContent.data;
    };
    await call('session_manage', { action: 'join', name: 'Guarded send author' }); const project = (await call('project_observe', {})).project as AIMuseProject;
    const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('guarded-send'), label: 'Guard send', commitMode: 'direct', operations }); const read = async () => (await call('project_observe', { projectId: project.id })).project as AIMuseProject;
    const source = project.tracks[project.trackOrder[0]]; const destination = project.tracks[project.trackOrder.find(id => project.tracks[id].kind === 'master')!]; const send = { ...entityBase('send'), sourceTrackId: source.id, destinationTrackId: destination.id, gainDb: -6, preFader: false, enabled: false };
    expect(await apply([{ kind: 'send.upsert', send }])).toMatchObject({ status: 'committed' }); expect(await apply([{ kind: 'send.delete', sendId: send.id, expectedRevision: 0 }])).toMatchObject({ status: 'committed' }); const before = await read();
    expect(await apply([{ kind: 'track.update', trackId: source.id, changes: { gainDb: -9 }, expectedRevision: before.tracks[source.id].revision }, { kind: 'send.upsert', send: { ...send, gainDb: -3 }, expectedRevision: 0 }])).toMatchObject({ status: 'conflict' }); const rejected = await read(); expect(rejected.revision).toBe(before.revision); expect(rejected.tracks).toEqual(before.tracks); expect(rejected.sends[send.id]).toBeUndefined();
    expect(await apply([{ kind: 'send.upsert', send }])).toMatchObject({ status: 'committed' }); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).sends[send.id]).toBeUndefined(); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).sends[send.id]).toMatchObject({ gainDb: -6, preFader: false, enabled: false }); expect(JSON.stringify(await call('aimuse_help', { topic: 'composition' }))).toContain('requires the send to still exist');
  });

  it('guards exact shared lyrics through authenticated public schemas, atomic edits and history', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: arguments_ } }, sessionId);
      expect(response.message?.error).toBeUndefined(); expect(response.message?.result?.isError).not.toBe(true);
      return (response.message?.result as { structuredContent: { data: Record<string, unknown> } }).structuredContent.data;
    };
    const joined = await call('session_manage', { action: 'join', name: 'Guarded lyrics author' }); const actor = joined.actor as { id: string }; const observed = await call('project_observe', {}); const project = observed.project as AIMuseProject;
    const schema = await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'lyrics.set' }); expect(JSON.stringify(schema.schemas)).toContain('expectedLyrics'); expect(JSON.stringify(schema.schemas)).toContain('200000'); const help = await call('aimuse_help', { topic: 'composition' }); expect(JSON.stringify(help)).toContain('expectedLyrics');
    const apply = (operations: unknown[]) => call('project_apply', { projectId: project.id, clientOperationId: createId('guarded-lyrics'), label: 'Guard shared lyrics', commitMode: 'direct', operations }); const read = async () => (await call('project_observe', { projectId: project.id })).project as AIMuseProject;
    const peer = '  First verse\n雪  '; expect(await apply([{ kind: 'lyrics.set', lyrics: peer, expectedLyrics: project.lyrics }])).toMatchObject({ status: 'committed' }); const before = await read(); expect(before.activity.at(-1)?.actor.id).toBe(actor.id);
    expect(await apply([{ kind: 'track.update', trackId: before.trackOrder[0], changes: { gainDb: -9 }, expectedRevision: before.tracks[before.trackOrder[0]].revision }, { kind: 'lyrics.set', lyrics: 'Stale overwrite', expectedLyrics: project.lyrics }])).toMatchObject({ status: 'conflict' }); const rejected = await read(); expect(rejected.lyrics).toBe(peer); expect(rejected.tracks).toEqual(before.tracks); expect(rejected.revision).toBe(before.revision);
    const fresh = '  Chorus\n雪  '; expect(await apply([{ kind: 'lyrics.set', lyrics: fresh, expectedLyrics: peer }])).toMatchObject({ status: 'committed' }); expect((await read()).lyrics).toBe(fresh); expect(await call('history_manage', { action: 'undo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).lyrics).toBe(peer); expect(await call('history_manage', { action: 'redo', projectId: project.id })).toMatchObject({ status: 'committed' }); expect((await read()).lyrics).toBe(fresh);
  });

  it('keeps the studio active through background creation, transient audio comparisons and undo', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, args: Record<string, unknown>) => {
      const { message } = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      const result = message?.result;
      expect(result?.isError, JSON.stringify(result?.content).slice(0, 300)).toBeFalsy();
      return { data: (result!.structuredContent as { data: Record<string, unknown> }).data, content: result!.content as { type: string; data?: string }[] };
    };
    await call('session_manage', { action: 'join', name: 'Composer' });
    const humanId = projects.getActiveProjectId();
    uiAttached = true;
    await call('transport_manage', { action: 'seek', tick: 1920 });
    const transport = audio.snapshot();
    expect(transport.tick).toBe(1920);
    const { data: opened } = await call('project_manage', { action: 'new', kind: 'song', name: 'Sketch' });
    expect(opened).toMatchObject({ activeProjectId: humanId, background: true });
    const projectId = opened.createdProjectId as string;
    expect(projectId).not.toBe(humanId);
    const { data: help } = await call('aimuse_help', { topic: 'score', projectId });
    const example = { ...help.example as object, preview: 'compare' };
    const { data, content } = await call('project_apply', example);
    expect(data).toMatchObject({ status: 'committed', revision: 1, preview: { status: 'ready', parts: [
      { side: 'before', revision: 0, peak: 0 }, { side: 'after', revision: 1, peak: expect.any(Number) },
    ] } });
    expect(content.map(block => block.type)).toEqual(['text', 'audio', 'audio']);
    const wav = Buffer.from(content[2].data!, 'base64');
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.subarray(44).some(byte => byte !== 0)).toBe(true);
    expect(wav.length).toBeLessThan(800_000);
    expect(projects.getProject(projectId)!.assets).toEqual({});
    const duplicate = await call('project_apply', example);
    expect(duplicate.data.status).toBe('duplicate');
    expect(duplicate.content).toHaveLength(1);
    const failed = await call('project_apply', { ...example, clientOperationId: 'far', previewAt: 50_000 });
    expect(failed.data).toMatchObject({ status: 'committed', revision: 2, preview: { status: 'unavailable' } });
    expect((await call('history_manage', { action: 'undo', projectId })).data.status).toBe('committed');
    expect(Object.keys(projects.getProject(projectId)!.clips)).toHaveLength(2);
    expect(projects.getActiveProjectId()).toBe(humanId);
    expect(audio.snapshot()).toMatchObject({ projectId: humanId, tick: 1920, graphRevision: transport.graphRevision });
    await call('project_manage', { action: 'activate', projectId });
    expect(audio.snapshot().projectId).toBe(projectId);
    uiAttached = false;
    const { data: headless } = await call('project_manage', { action: 'new', kind: 'sfx' });
    expect(headless.createdProjectId).toBe(projects.getActiveProjectId());
  });

  it('builds editable game starters and transforms only a current MIDI target', async () => {
    const { sessionId } = await initialize();
    const projectId = projects.getActiveProjectId()!;
    const rpc = async (name: string, args: Record<string, unknown>) => {
      const { message } = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(message?.result?.isError, JSON.stringify(message?.result?.content).slice(0, 300)).toBeFalsy();
      return (message!.result!.structuredContent as { data: Record<string, unknown> }).data;
    };
    await rpc('session_manage', { action: 'join', name: 'Game composer' });
    const { example } = await rpc('aimuse_help', { topic: 'starters' });
    const first = await rpc('project_apply', example as Record<string, unknown>);
    expect(first).toMatchObject({ status: 'committed', preview: { status: 'ready' }, deliverableId: expect.any(String) });
    expect((first.preview as { parts: { peak: number }[] }).parts[0].peak).toBeGreaterThan(0);
    const { items } = await rpc('project_observe', { projectId, view: 'clips' });
    const { target } = (items as { target: { clipId: string; revision: number } }[])[0];
    const edit = { projectId, clientOperationId: 'lift', label: 'Up a third', transform: { target, transpose: 4 }, preview: 'compare' };
    expect(await rpc('project_apply', edit)).toMatchObject({ status: 'committed', preview: { status: 'ready' } });
    expect(await rpc('project_observe', { projectId, view: 'notes', clipId: target.clipId })).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ pitch: 80 })]) });
    expect(await rpc('project_apply', { ...edit, clientOperationId: 'stale-lift' })).toMatchObject({ status: 'conflict' });
    for (const [index, kind] of ['confirm', 'impact', 'explore', 'chase', 'drums', 'chords'].entries()) {
      const data = await rpc('project_apply', { projectId, clientOperationId: kind, label: kind, starter: { kind, at: 16 + index * 16 } });
      expect(data, kind).toMatchObject({ status: 'committed' });
    }
    const sfx = await rpc('project_observe', { projectId, view: 'sfx' });
    expect(sfx).toMatchObject({ total: 5, items: expect.arrayContaining([expect.objectContaining({ variantCount: 1, seamlessLoop: true })]) });
    expect(await rpc('project_observe', { projectId, view: 'structure' })).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ energy: .9 })]) });
  });

  it('discovers, commits, inspects and guards a musical score through tools alone', async () => {
    const { sessionId } = await initialize();
    const rpc = async (name: string, args: Record<string, unknown>, invalid = false) => {
      const { message } = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(message?.error).toBeUndefined();
      expect(Boolean(message?.result?.isError), JSON.stringify(message?.result?.content).slice(0, 300)).toBe(invalid);
      return (message?.result?.structuredContent as { data: Record<string, unknown> } | undefined)?.data ?? {};
    };
    const { actor } = await rpc('session_manage', { action: 'join', name: 'Score editor' });
    expect(await rpc('aimuse_help', { query: 'transpose' })).toMatchObject({ items: [
      { tool: 'project_apply', operationKind: 'midi.semantic', schema: { tool: 'aimuse_help', arguments: { topic: 'operation-schemas', operationKind: 'midi.semantic' } } },
      { tool: 'aimuse_help', arguments: { topic: 'transform' } },
    ] });
    expect(await rpc('aimuse_help', { topic: 'tasks', query: 'import media' })).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ tool: 'media_manage', required: ['paths'] })]) });
    expect(await rpc('aimuse_help', { topic: 'presets', query: 'grand piano', limit: 1 })).toMatchObject({ items: [{ bank: 0, program: 0 }] });
    const { projectId } = await rpc('project_observe', { view: 'tracks' });
    const example = (await rpc('aimuse_help', { topic: 'score' })).example as { score: Record<string, unknown>[]; projectId: string };
    expect(example.projectId).toBe(projectId);
    await rpc('project_apply', { ...example, operations: [{ kind: 'project.rename', name: 'No' }] }, true);
    await rpc('project_apply', { ...example, score: [...example.score, { name: 'Outside', beats: 1, notes: [[0, 60, 1.5, 92]] }] }, true);
    expect(projects.getActiveProject()!.revision).toBe(0);
    const written = await rpc('project_apply', example);
    expect(written).toMatchObject({ status: 'committed', revision: 1, created: [{ name: 'Keys', notes: 4 }, { name: 'Bass', notes: 2 }] });
    const duplicate = await rpc('project_apply', example);
    expect(duplicate.status).toBe('duplicate');
    expect(duplicate.created).toBeUndefined();
    const [{ trackId, clipId }] = written.created as { trackId: string; clipId: string }[];
    for (const view of ['mix', 'events', 'assets', 'structure', 'automation', 'routing', 'takes', 'versions', 'sfx']) {
      const page = await rpc('project_observe', { view, ...(view === 'events' ? { clipId } : {}) });
      expect(page).toMatchObject({ projectId, revision: 1, view, items: expect.any(Array) });
      expect(page.project).toBeUndefined();
    }
    const mix = await rpc('media_manage', { action: 'measure-mix', projectId }) as unknown as import('../../src/common/mix-analysis').MixAnalysis;
    expect(mix.master.samplePeak).toBeGreaterThan(0);
    expect(mix.tracks[trackId].peakL).toBeGreaterThan(0);
    const tracks = await rpc('project_observe', { view: 'tracks' });
    const { target } = (tracks.items as { id: string; target: unknown }[]).find(item => item.id === trackId)!;
    expect(tracks.project).toBeUndefined();
    expect(target).toMatchObject({ createdBy: (actor as { id: string }).id });
    expect(await rpc('project_observe', { view: 'devices', trackId })).toMatchObject({ items: [{ builtinKind: 'soundfont' }] });
    expect(await rpc('project_observe', { view: 'clips', trackId })).toMatchObject({ items: [{ id: clipId, durationTicks: 7680, loopLengthTicks: 3840 }] });
    expect(await rpc('project_observe', { view: 'notes', clipId, offset: 2, limit: 1 })).toMatchObject({ nextOffset: 3, total: 4, items: [{ startTick: 1440, pitch: 67, durationTicks: 1440 }] });
    const add = { projectId, clientOperationId: 'append', label: 'Answer', score: [{ ...example.score[0], target, at: 8 }] };
    expect(await rpc('project_apply', add)).toMatchObject({ status: 'committed', revision: 2 });
    expect(await rpc('history_manage', { action: 'undo', projectId })).toMatchObject({ status: 'committed' });
    expect(await rpc('project_observe', { view: 'clips', trackId })).toMatchObject({ total: 1 });
    // Appending a clip does not revise its parent. Change the target itself to exercise the guard.
    expect(await rpc('project_apply', { projectId, label: 'Rename', clientOperationId: 'rename-target',
      operations: [{ kind: 'track.update', trackId, changes: { name: 'New keys' } }] })).toMatchObject({ status: 'committed' });
    expect(await rpc('project_apply', { ...add, clientOperationId: 'stale' })).toMatchObject({ status: 'conflict' });
  });

  it('lets a cold client compose and render using only public help payloads and nested tool schemas', async () => {
    const { sessionId } = await initialize();
    const call = async (name: string, arguments_: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: arguments_ } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      return response.message?.result as { isError?: boolean; structuredContent?: { data: Record<string, unknown> }; content: Array<{ text: string }> };
    };
    const joined = await call('session_manage', { action: 'join', name: 'Cold composer' });
    const actor = joined.structuredContent!.data.actor as { id: string };
    const observed = await call('project_observe', {});
    const project = observed.structuredContent!.data.project as { id: string };
    const help = await call('aimuse_help', { topic: 'composition' });
    const example = help.structuredContent!.data.example as Record<string, unknown>;
    const instruments = await call('aimuse_help', { topic: 'instruments' });
    expect((instruments.structuredContent!.data.library as { presets: unknown[] }).presets).toHaveLength(287);
    expect(JSON.stringify(example)).toContain('generaluser-gs-2.0.3');
    expect(example.projectId).toBe(project.id);
    const contract = await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'midi.note.add' });
    expect(JSON.stringify(contract.structuredContent!.data.schemas)).toContain('releaseVelocity');
    const controlContract = await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'midi.control.update' });
    expect(JSON.stringify(controlContract.structuredContent!.data.schemas)).toContain('controller');
    const splitContract = await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'clip.split' });
    expect(JSON.stringify(splitContract.structuredContent!.data.schemas)).toContain('preserveSource');
    expect(JSON.stringify(splitContract.structuredContent!.data.schemas)).toContain('preserveMidiState');
    const audioContract = await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'clip.update' });
    expect(JSON.stringify(audioContract.structuredContent!.data.schemas)).toContain('expectedAssetRevision');
    expect(JSON.stringify(help.structuredContent!.data)).toContain('expectedAssetRevision');
    expect(JSON.stringify(help.structuredContent!.data)).toContain('preserveSource=true');
    expect(JSON.stringify(help.structuredContent!.data)).toContain('preserveMidiState=true');
    const rendering = await call('aimuse_help', { topic: 'rendering' });
    expect(JSON.stringify(rendering.structuredContent!.data)).toContain('Saturator');
    const capabilities = rendering.structuredContent!.data.capabilities as { devices: string[]; eq: string; reverb: string; limiter: string; synth: string; chorus: string; delay: string; gate: string; sampler: string; drumRack: string; saturator: string };
    expect(capabilities.devices).toContain('saturator'); expect(capabilities.saturator).toContain('no automatic gain compensation, filtering or oversampling');
    expect(capabilities.devices).toContain('eq'); expect(capabilities.eq).toContain('lowGain/midGain/highGain'); expect(capabilities.eq).toContain('120/6000 Hz');
    expect(capabilities.devices).toContain('reverb'); expect(capabilities.reverb).toContain('tailMilliseconds');
    expect(capabilities.devices).toContain('limiter'); expect(capabilities.limiter).toContain('not true-peak'); expect(capabilities.limiter).toContain('normalization');
    expect(capabilities.devices).toContain('sampler'); expect(capabilities.sampler).toContain('rootNote'); expect(capabilities.sampler).toContain('256 MiB'); expect(capabilities.sampler).toContain('device.update changes.sampler'); expect(capabilities.sampler).toContain('sourceStartSample'); expect(capabilities.sampler).toContain('end frame is exclusive'); expect(capabilities.sampler).toContain('loopEnabled'); expect(capabilities.sampler).toContain('periodic sinc taps');
    expect(capabilities.devices).toContain('drum-rack'); expect(capabilities.drumRack).toContain('ignoring note length'); expect(capabilities.drumRack).toContain('256 MiB combined distinct encoded WAV bytes per rack'); expect(capabilities.drumRack).toContain('not a total decoded-memory guarantee'); expect(capabilities.drumRack).toContain('device.update changes.drumRack');
    expect(capabilities.devices).toContain('gate'); expect(capabilities.gate).toContain('6 dB'); expect(capabilities.gate).toContain('fixed 1 ms'); expect(capabilities.gate).toContain('starts closed');
    expect(capabilities.delay).toContain('not clipped at full scale'); expect(capabilities.delay).toContain('1/(1-feedback)');
    expect(capabilities.devices).toContain('chorus'); expect(capabilities.chorus).toContain('15 ms'); expect(capabilities.chorus).toContain('quarter cycle'); expect(capabilities.chorus).toContain('Depth 0 retains');
    expect(capabilities.synth).toContain('1 saw, 2 square'); expect(capabilities.synth).toContain('residual aliasing'); expect(capabilities.synth).toContain('device.parameter.set'); expect(capabilities.synth).toContain('decay (0..10 seconds, default 0)'); expect(capabilities.synth).toContain('sustain (0..1 linear amplitude, default 1)'); expect(capabilities.synth).toContain('actual level at note-off');
    const listed = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/list', params: {} }, sessionId);
    const apply = (listed.message?.result?.tools as Array<{ name: string; inputSchema: unknown }>).find((tool) => tool.name === 'project_apply')!;
    const catalog = await call('aimuse_help', { topic: 'operation-schemas' });
    const schemaText = JSON.stringify(catalog.structuredContent!.data.schemas);
    expect(JSON.stringify(apply.inputSchema).length).toBeLessThan(schemaText.length / 4);
    expect(apply.inputSchema).toMatchObject({ properties: { operations: expect.any(Object), score: expect.any(Object) } });
    expect(schemaText).toContain('rootNote'); expect(schemaText).toContain('drumRack');
    expect(schemaText).toContain('sourceDurationSamples'); expect(schemaText).toContain('releaseVelocity'); expect(schemaText).toContain('parameters');
    expect(schemaText).not.toContain('provenance.register');
    const committed = await call('project_apply', example); expect(committed.structuredContent!.data.status).toBe('committed');
    const after = await call('project_observe', {}); const state = after.structuredContent!.data.project as { tracks: Record<string, { createdBy: string; name: string }> };
    expect(Object.values(state.tracks).find((track) => track.name === 'Help melody')?.createdBy).toBe(actor.id);
    const duplicate = await call('project_apply', example); expect(duplicate.structuredContent!.data.status).toBe('duplicate');
    const midiClip = Object.values((after.structuredContent!.data.project as { clips: Record<string, MidiClip> }).clips).find(clip => clip.kind === 'midi')!;
    const transformSchema = await call('aimuse_help', { topic: 'operation-schemas', operationKind: 'midi.semantic' });
    expect(JSON.stringify(transformSchema.structuredContent!.data.schemas)).toContain('Explicit selections must be nonempty, unique');
    const rejectedSelection = await call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Reject stale selected notes', operations: [{ kind: 'midi.semantic', clipId: midiClip.id, action: 'transpose', semitones: 12, noteIds: [midiClip.noteOrder[0], 'missing-selected-note'], expectedRevision: midiClip.revision }] });
    expect(rejectedSelection.structuredContent!.data.status).toBe('conflict');
    const unchangedClip = ((await call('project_observe', {})).structuredContent!.data.project as { clips: Record<string, MidiClip> }).clips[midiClip.id];
    expect(unchangedClip).toEqual(midiClip);
    const cc = { ...entityBase('control'), tick: 0, controller: 11, value: 1, channel: 0 };
    const ccAdded = await call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Add expression', operations: [{ kind: 'midi.control.add', clipId: midiClip.id, event: cc, expectedRevision: midiClip.revision }] });
    expect(ccAdded.structuredContent!.data.status).toBe('committed');
    const ccEdited = await call('project_apply', { projectId: project.id, clientOperationId: createId('op'), label: 'Edit expression', operations: [{ kind: 'midi.control.update', clipId: midiClip.id, eventId: cc.id, changes: { value: 0.5 }, expectedRevision: midiClip.revision + 1 }] });
    expect(ccEdited.structuredContent!.data.status).toBe('committed');
    const ccState = ((await call('project_observe', {})).structuredContent!.data.project as { clips: Record<string, MidiClip> }).clips[midiClip.id];
    expect(ccState.controls[cc.id]).toMatchObject({ value: 0.5, createdBy: actor.id, updatedBy: actor.id, revision: 1 });
    const soundfontId = (example.operations as Array<{ kind: string; device?: { id: string; builtinKind?: string } }>).find((operation) => operation.device?.builtinKind === 'soundfont')!.device!.id;
    const selected = await call('plugin_manage', { action: 'set-preset', projectId: project.id, deviceId: soundfontId, presetName: 'Fast Strings' });
    expect(selected.structuredContent!.data.status).toBe('committed');
    const selectedProject = (await call('project_observe', {})).structuredContent!.data.project as { devices: Record<string, { soundfont: { program: number } }> };
    expect(selectedProject.devices[soundfontId].soundfont.program).toBe(48);
    const missing = await call('plugin_manage', { action: 'set-preset', projectId: project.id, deviceId: soundfontId, presetName: 'Not a real preset' });
    expect(missing.structuredContent!.data.status).toBe('conflict');
    // File authority is test setup; composition itself consumes only public responses.
    await authority.install({ version: 1, id: createId('policy'), issuedAt: nowIso(), expiresAt: new Date(Date.now() + 60_000).toISOString(), maxRuntimeMinutes: 5, readRoots: [root], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false });
    const exported = await call('export_manage', { projectId: project.id, kind: 'master', destination: join(root, 'cold-composition.wav'), format: 'wav' });
    const jobId = exported.structuredContent!.data.jobId;
    expect(typeof jobId).toBe('string');
    let job: Record<string, unknown> = {};
    for (let attempt = 0; attempt < 100; attempt += 1) { const result = await call('job_manage', { action: 'wait', jobId, timeoutMs: 100 }); job = result.structuredContent!.data; if (['completed', 'failed', 'waiting-for-user'].includes(String(job.status))) break; }
    expect(job.status).toBe('completed');
    const wav = decodeWav(await readFile(join(root, 'cold-composition.wav')));
    expect(wav.data[0].some((sample) => Math.abs(sample) > 0.01)).toBe(true);
  });

  it('rejects unauthenticated and malformed requests before creating state', async () => {
    const { instanceId, profileId } = host.connection();
    expect(instanceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(profileId).toBe('A'.repeat(64));
    const unauthenticatedHealth = await fetch(url.replace('/mcp', '/health'));
    expect(unauthenticatedHealth.status).toBe(401);
    const health = await getHealth();
    expect(health.status).toBe(200);
    await expect(health.json()).resolves.toMatchObject({ name: 'AIMuse Engine', status: 'ok', pid: process.pid, instanceId, profileId, uiRequired: false });

    const unauthorized = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(unauthorized.status).toBe(401);
    expect(unauthorized.headers.get('www-authenticate')).toContain('Bearer');

    const malformed = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{broken' });
    expect(malformed.status).toBe(400);
    await expect(malformed.json()).resolves.toMatchObject({ error: 'invalid_json' });

    const oversized = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ value: 'x'.repeat(4 * 1024 * 1024) }) });
    expect(oversized.status).toBe(413);
    await expect(oversized.json()).resolves.toMatchObject({ error: 'body_too_large' });
  });

  it('discards engine-scoped MCP authority when the listener stops', async () => {
    expect(host.connection()).toMatchObject({ url, token });
    const portSettings = await readFile(join(root, 'mcp-port.json'), 'utf8');
    expect(portSettings).not.toContain(token);
    expect(JSON.parse(portSettings)).toMatchObject({ version: 1, preferredPort: expect.any(Number) });
    await host.stop();
    expect(host.connection()).toMatchObject({ url: undefined, token: '' });
  });

  it('does not make the listener depend on persisted port preferences', async () => {
    await host.stop();
    const blockedParent = join(root, 'not-a-directory');
    await writeFile(blockedParent, 'blocks preference persistence\n');
    const secondToken = Buffer.alloc(32, 0x75).toString('base64url');
    const secondary = new McpHost({
      appVersion: 'test', profileId: 'B'.repeat(64), portSettingsPath: join(blockedParent, 'mcp-port.json'), cacheRoot: join(root, 'secondary-managed'),
      projects, audio, authority,
      media: new MediaManager(join(root, 'secondary-managed'), projects, authority),
      plugins: new PluginManager(join(root, 'secondary-plugins.json'), undefined, projects, authority),
      exports: new ExportManager(projects, audio, authority),
    });
    try {
      const started = await secondary.start(secondToken);
      expect(started.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/u);
      expect(secondary.connection()).toMatchObject({ url: started.url, token: secondToken });
      await expect(access(join(blockedParent, 'mcp-port.json'))).rejects.toThrow();
    } finally {
      await secondary.stop();
    }
  });

  it('rejects authenticated MCP deletion of historical provenance without changing its bytes or meaning', async () => {
    const { projectId, provenanceId } = await openHistoricalProvenanceProject();
    const beforeProject = projects.getActiveProject()!;
    const before = structuredClone(beforeProject.provenance);
    const beforeBytes = JSON.stringify(before);
    const { sessionId } = await initialize();
    const joined = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'session_manage', arguments: { action: 'join', name: 'Legacy Boundary Agent' } } }, sessionId);
    expect(joined.message?.error).toBeUndefined();

    const applied = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'project_apply', arguments: {
      projectId, clientOperationId: 'reject-mcp-provenance-delete', label: 'Reject MCP provenance deletion', commitMode: 'direct',
      operations: [{ kind: 'provenance.delete', provenanceId, expectedRevision: before[provenanceId].revision }],
    } } }, sessionId);
    expect(applied.message?.error).toBeUndefined();
    expect(applied.message?.result?.isError).not.toBe(true);
    const content = applied.message?.result?.content as Array<{ text: string }>;
    expect(JSON.parse(content[0].text)).toMatchObject({
      status: 'conflict', message: expect.stringMatching(/provenance\.delete.*historical generation provenance is read-only/i),
    });
    const afterProject = projects.getActiveProject()!;
    expect(afterProject.revision).toBe(beforeProject.revision);
    expect(afterProject.provenance).toEqual(before);
    expect(JSON.stringify(afterProject.provenance)).toBe(beforeBytes);
  });

  it('reports MIDI input capture unavailable before authority, approval, or transport can imply a backend', async () => {
    const { sessionId } = await initialize();
    const transport = vi.spyOn(audio, 'transport');
    const callMidiRecord = async () => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'transport_manage', arguments: { action: 'record', recordingSource: 'midi-input' } } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      const content = response.message?.result?.content as Array<{ text: string }>;
      return JSON.parse(content[0].text) as Record<string, unknown>;
    };

    const beforeJobs = projects.listJobs();
    await expect(callMidiRecord()).resolves.toMatchObject({ error: 'midi_input_unavailable', retryable: false, next: { guidance: expect.stringContaining('Do not treat transport recording state as MIDI capture') } });
    expect(transport).not.toHaveBeenCalled();
    expect(projects.listJobs()).toEqual(beforeJobs);

    const now = Date.now();
    await expect(authority.install({
      version: 1, id: 'midi-input-authorized-without-backend', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), maxRuntimeMinutes: 5,
      readRoots: [], writeRoots: [], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: true, allowMidiOutput: false,
    })).resolves.toEqual({ installed: true });
    await expect(callMidiRecord()).resolves.toMatchObject({ error: 'midi_input_unavailable', retryable: false });
    expect(transport).not.toHaveBeenCalled();
    expect(projects.listJobs()).toEqual(beforeJobs);
  });

  it('publishes credential-free receiver acknowledgements and poisons duplicate request IDs', async () => {
    const requestId = '33333333-3333-4333-8333-333333333333';
    const { instanceId, profileId } = host.connection();
    expect(host.beginShowAcknowledgement(requestId)).toBe(true);
    const pending = await (await getHealth()).json() as { showAcknowledgements: Array<Record<string, unknown>> };
    expect(pending.showAcknowledgements).toEqual([expect.objectContaining({ requestId, status: 'pending', pid: process.pid, instanceId, profileId, attempts: 1 })]);
    expect(pending.showAcknowledgements[0]).not.toHaveProperty('acknowledgedAt');
    expect(host.completeShowAcknowledgement(requestId, 'accepted')).toBe(true);
    const accepted = await (await getHealth()).json() as { showAcknowledgements: Array<Record<string, unknown>> };
    expect(accepted.showAcknowledgements).toEqual([expect.objectContaining({ requestId, status: 'accepted', pid: process.pid, instanceId, profileId, attempts: 1 })]);
    expect(JSON.stringify(accepted.showAcknowledgements)).not.toContain(token);

    expect(host.beginShowAcknowledgement(requestId)).toBe(false);
    const duplicated = await (await getHealth()).json() as { showAcknowledgements: Array<Record<string, unknown>> };
    expect(duplicated.showAcknowledgements).toEqual([expect.objectContaining({ requestId, status: 'rejected', reason: 'duplicate-request', attempts: 2 })]);
    expect(host.completeShowAcknowledgement(requestId, 'accepted')).toBe(false);
    expect(host.beginShowAcknowledgement('malformed')).toBe(false);
    expect(host.showAcknowledgements()).toHaveLength(1);

    for (let index = 0; index < 63; index += 1) expect(host.beginShowAcknowledgement(`00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`)).toBe(true);
    expect(host.showAcknowledgements()).toHaveLength(64);
    expect(host.beginShowAcknowledgement('ffffffff-ffff-4fff-8fff-ffffffffffff')).toBe(false);
    expect(host.showAcknowledgements()).toHaveLength(64);
    expect(host.showAcknowledgements()).toContainEqual(expect.objectContaining({ requestId, status: 'rejected', attempts: 2, reason: 'duplicate-request' }));
  });

  it('negotiates resource subscriptions and reads every public resource shape', async () => {
    const { sessionId, message } = await initialize();
    expect(message.result).toMatchObject({ capabilities: { resources: { subscribe: true, listChanged: true } } });
    const joined = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'session_manage', arguments: { action: 'join', name: 'Resource Owner' } } }, sessionId);
    const actorId = (JSON.parse((((joined.message?.result?.content as Array<{ text: string }>)[0]).text)) as { actor: { id: string } }).actor.id;

    const project = projects.getActiveProject()!;
    const mediaBytes = Buffer.from('{"fixture":"analysis-resource"}\n');
    const mediaPath = join(root, 'analysis-resource.json');
    await writeFile(mediaPath, mediaBytes);
    const asset: MediaAsset = {
      ...entityBase('asset', HUMAN_ACTOR),
      kind: 'analysis',
      name: 'analysis-resource.json',
      mimeType: 'application/json',
      sha256: createHash('sha256').update(mediaBytes).digest('hex'),
      byteLength: mediaBytes.byteLength,
      storage: 'managed-cache',
      externalPath: mediaPath,
      source: 'system',
    };
    const transaction: ProjectTransaction = {
      id: createId('tx'), clientOperationId: 'mcp-resource-fixture', projectId: project.id, actor: HUMAN_ACTOR,
      label: 'Register MCP resource fixture', createdAt: nowIso(), operations: [{ kind: 'asset.add', asset }], checkpointPolicy: 'none',
    };
    await expect(projects.apply(transaction, HUMAN_ACTOR)).resolves.toMatchObject({ status: 'committed', revision: 1 });
    projects.registerAssetSource(asset.id, mediaPath);
    const timestamp = nowIso();
    const job: AsyncJob = { id: 'job-resource-fixture', ownerActorId: actorId, projectId: project.id, kind: 'render', status: 'completed', progress: 1, message: 'Resource fixture complete.', createdAt: timestamp, updatedAt: timestamp, cancellable: false, result: { assetId: asset.id } };
    projects.upsertJob(job);

    const list = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'resources/list', params: {} }, sessionId);
    expect(list.message?.error).toBeUndefined();
    expect((list.message?.result?.resources as Array<{ uri: string }>).map((resource) => resource.uri).sort()).toEqual(['aimuse://guide', 'aimuse://plugins', 'aimuse://projects', 'aimuse://sessions']);
    const templates = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'resources/templates/list', params: {} }, sessionId);
    expect(templates.message?.error).toBeUndefined();
    expect((templates.message?.result?.resourceTemplates as Array<{ uriTemplate: string }>).map((resource) => resource.uriTemplate).sort()).toEqual([
      'aimuse://jobs/{id}',
      'aimuse://projects/{id}/changes/{revision}',
      'aimuse://projects/{id}/manifest',
      'aimuse://projects/{id}/snapshot',
      'aimuse://projects/{id}/trace',
      'aimuse://projects/{projectId}/media/{assetId}',
    ]);

    const readResource = async (uri: string) => {
      const read = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'resources/read', params: { uri } }, sessionId);
      expect(read.message?.error).toBeUndefined();
      const contents = read.message?.result?.contents as Array<{ uri: string; mimeType?: string; text?: string; blob?: string }>;
      expect(contents).toHaveLength(1);
      expect(contents[0].uri).toBe(uri);
      return contents[0];
    };

    const projectList = JSON.parse((await readResource('aimuse://projects')).text!) as Array<{ id: string }>;
    expect(projectList.map((value) => value.id)).toContain(project.id);
    const sessions = JSON.parse((await readResource('aimuse://sessions')).text!) as { presence: unknown[]; jobs: Array<{ id: string }> };
    expect(sessions).toMatchObject({ presence: [expect.objectContaining({ actor: expect.objectContaining({ id: actorId }) })], jobs: [expect.objectContaining({ id: job.id })] });
    expect(JSON.parse((await readResource('aimuse://plugins')).text!)).toEqual([]);
    const guide = (await readResource('aimuse://guide')).text!;
    expect(guide).toContain('a human must allow or deny');
    expect(guide).toContain('trace_replay');

    const manifest = JSON.parse((await readResource(`aimuse://projects/${project.id}/manifest`)).text!) as Record<string, unknown>;
    expect(manifest).toMatchObject({ id: project.id, revision: 1, assets: 1 });
    const snapshot = JSON.parse((await readResource(`aimuse://projects/${project.id}/snapshot`)).text!) as { id: string; assets: Record<string, unknown> };
    expect(snapshot.id).toBe(project.id);
    expect(snapshot.assets).toHaveProperty(asset.id);
    const changes = JSON.parse((await readResource(`aimuse://projects/${project.id}/changes/0`)).text!) as Array<{ revision: number }>;
    expect(changes).toEqual([expect.objectContaining({ revision: 1 })]);
    const trace = (await readResource(`aimuse://projects/${project.id}/trace`)).text!;
    expect(trace.split('\n').filter(Boolean).map((line) => JSON.parse(line))).toEqual([expect.objectContaining({ transaction: expect.objectContaining({ clientOperationId: transaction.clientOperationId }) })]);
    expect(JSON.parse((await readResource(`aimuse://jobs/${job.id}`)).text!)).toMatchObject({ id: job.id, status: 'completed', result: { assetId: asset.id } });
    const media = await readResource(`aimuse://projects/${project.id}/media/${asset.id}`);
    expect(media.mimeType).toBe(asset.mimeType);
    expect(Buffer.from(media.blob!, 'base64')).toEqual(mediaBytes);
  });

  it('teaches a cold tools-only client conditional contracts, workflow, privacy, polling, and human boundaries', async () => {
    const { sessionId, message } = await initialize();
    expect(String(message.result?.instructions)).toContain('Call aimuse_help(getting-started)');
    expect(String(message.result?.instructions)).toContain('Human approvals cannot be granted through MCP');
    expect(String(message.result?.instructions)).toContain('trace_replay');

    const listed = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/list', params: {} }, sessionId);
    expect(listed.message?.error).toBeUndefined();
    type ToolContract = { name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>; annotations?: Record<string, boolean> };
    const tools = listed.message?.result?.tools as ToolContract[];
    expect(tools).toHaveLength(12);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(30);
      expect(tool.inputSchema).toMatchObject({ type: 'object' });
      expect(tool.outputSchema).toMatchObject({ type: 'object', properties: { data: { description: expect.any(String) }, next: { description: expect.any(String) } } });
    }

    const contract = (name: string) => tools.find((tool) => tool.name === name)!;
    const branch = (name: string, action: string) => (contract(name).inputSchema.oneOf as Array<{ properties: { action: { const: string } }; required: string[] }>).find((value) => value.properties.action.const === action)!;
    expect(branch('session_manage', 'join').required).toEqual(['action', 'name']);
    expect(branch('project_manage', 'open').required).toEqual(['action', 'path']);
    expect(branch('project_manage', 'unpack').required).toEqual(['action', 'path', 'destination']);
    expect(branch('transport_manage', 'seek').required).toEqual(['action', 'tick']);
    expect(branch('media_manage', 'import').required).toEqual(['action', 'paths']);
    expect(branch('plugin_manage', 'set-parameter').required).toEqual(['action', 'deviceId', 'parameterId', 'value']);
    expect(branch('job_manage', 'wait').required).toEqual(['action', 'jobId']);
    expect((contract('project_manage').inputSchema.properties as Record<string, { description?: string }>).destination.description).toContain('authority');
    expect((contract('project_apply').inputSchema.properties as Record<string, { description?: string }>).clientOperationId.description).toContain('idempotency');
    expect(contract('trace_replay').inputSchema).toMatchObject({ required: ['projectId', 'transactionId'] });
    expect(contract('trace_replay').annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    expect(JSON.stringify(contract('job_manage').inputSchema)).not.toContain('approve');

    const help = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'aimuse_help', arguments: { topic: 'jobs-and-approvals' } } }, sessionId);
    const helpText = JSON.parse((((help.message?.result?.content as Array<{ text: string }>)[0]).text)) as Record<string, unknown>;
    expect(helpText).toMatchObject({ topic: 'jobs-and-approvals', fullGuideResource: 'aimuse://guide' });
    expect(String(helpText.guidance)).toContain('human must decide');
    expect(help.message?.result?.structuredContent).toMatchObject({ data: helpText });

    for (const [name, args] of [
      ['project_manage', { action: 'open' }],
      ['project_manage', { action: 'list', path: join(root, 'not-allowed') }],
      ['project_apply', { projectId: projects.getActiveProjectId(), clientOperationId: 'missing-branch-id', label: 'Invalid branch', operations: [{ kind: 'project.rename', name: 'No mutation' }], commitMode: 'branch' }],
      ['job_manage', { action: 'approve', jobId: 'not-a-job' }],
    ] as const) {
      const rejected = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(rejected.message?.error).toBeUndefined();
      expect(rejected.message?.result?.isError).toBe(true);
    }
    expect(projects.getActiveProject()).toMatchObject({ name: 'New Song', revision: 0 });
  });

  it('routes exact resource updates only to subscribed live sessions', async () => {
    const first = await initialize();
    const second = await initialize();
    const project = projects.getActiveProject()!;
    const manifest = `aimuse://projects/${project.id}/manifest`;
    const snapshot = `aimuse://projects/${project.id}/snapshot`;
    const changes = (revision: number) => `aimuse://projects/${project.id}/changes/${revision}`;
    const subscription = async (sessionId: string, method: 'resources/subscribe' | 'resources/unsubscribe', uri: string) => {
      const result = await request({ jsonrpc: '2.0', id: createRequestId(), method, params: { uri } }, sessionId);
      expect(result.message?.error).toBeUndefined();
      expect(result.message?.result).toEqual({});
    };
    const rename = async (name: string, clientOperationId: string, revision: number) => {
      const transaction: ProjectTransaction = { id: createId('tx'), clientOperationId, projectId: project.id, actor: HUMAN_ACTOR, label: name, createdAt: nowIso(), operations: [{ kind: 'project.rename', name }], checkpointPolicy: 'none' };
      await expect(projects.apply(transaction, HUMAN_ACTOR)).resolves.toMatchObject({ status: 'committed', revision });
    };
    const updatedUris = (stream: NotificationStream) => stream.messages.map((message) => {
      expect(message.method).toBe('notifications/resources/updated');
      return message.params?.uri;
    });
    const streams: NotificationStream[] = [];

    try {
      await subscription(first.sessionId, 'resources/subscribe', manifest);
      await subscription(first.sessionId, 'resources/subscribe', changes(0));
      await subscription(second.sessionId, 'resources/subscribe', snapshot);
      const firstStream = await openNotificationStream(first.sessionId); streams.push(firstStream);
      const secondStream = await openNotificationStream(second.sessionId); streams.push(secondStream);

      await rename('Subscription revision 1', 'subscription-revision-1', 1);
      await waitForMessages(firstStream, 2);
      await waitForMessages(secondStream, 1);
      expect(updatedUris(firstStream).sort()).toEqual([changes(0), manifest].sort());
      expect(updatedUris(secondStream)).toEqual([snapshot]);

      firstStream.messages.length = 0; secondStream.messages.length = 0;
      await subscription(first.sessionId, 'resources/subscribe', changes(1));
      await subscription(first.sessionId, 'resources/unsubscribe', manifest);
      await subscription(first.sessionId, 'resources/unsubscribe', changes(0));
      await subscription(first.sessionId, 'resources/unsubscribe', changes(1));
      await rename('Subscription revision 2', 'subscription-revision-2', 2);
      await waitForMessages(secondStream, 1);
      expect(firstStream.messages).toEqual([]);
      expect(updatedUris(secondStream)).toEqual([snapshot]);

      firstStream.messages.length = 0; secondStream.messages.length = 0;
      await subscription(first.sessionId, 'resources/subscribe', manifest);
      await subscription(first.sessionId, 'resources/subscribe', snapshot);
      await subscription(first.sessionId, 'resources/subscribe', changes(2));
      await closeSession(first.sessionId, firstStream);
      const stale = await fetch(url, { method: 'GET', headers: { authorization: `Bearer ${token}`, accept: 'text/event-stream', 'mcp-session-id': first.sessionId } });
      expect(stale.status).toBe(404);

      const third = await initialize();
      await subscription(third.sessionId, 'resources/subscribe', manifest);
      await subscription(third.sessionId, 'resources/subscribe', changes(2));
      const thirdStream = await openNotificationStream(third.sessionId); streams.push(thirdStream);
      await rename('Subscription revision 3', 'subscription-revision-3', 3);
      await waitForMessages(secondStream, 1);
      await waitForMessages(thirdStream, 2);
      expect(firstStream.messages).toEqual([]);
      expect(updatedUris(secondStream)).toEqual([snapshot]);
      expect(updatedUris(thirdStream).sort()).toEqual([changes(2), manifest].sort());

      await closeSession(second.sessionId, secondStream);
      await closeSession(third.sessionId, thirdStream);
    } finally {
      for (const stream of streams) stream.abort();
      await Promise.all(streams.map((stream) => stream.done));
    }
  });

  it('publishes the twelve tool-first contracts and applies edits with server-authenticated attribution', async () => {
    const { sessionId, message } = await initialize();
    expect(message.result).toMatchObject({ protocolVersion: LATEST_PROTOCOL_VERSION, serverInfo: { name: 'aimuse', version: 'test' } });

    const listed = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/list', params: {} }, sessionId);
    const tools = (listed.message?.result?.tools as Array<{ name: string }>).map((tool) => tool.name).sort();
    expect(tools).toEqual(['aimuse_help', 'export_manage', 'history_manage', 'job_manage', 'media_manage', 'plugin_manage', 'project_apply', 'project_manage', 'project_observe', 'session_manage', 'trace_replay', 'transport_manage']);

    const joined = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'session_manage', arguments: { action: 'join', name: 'Composer Agent', client: { product: 'contract-test', model: 'fixture' } } } }, sessionId);
    const joinPayload = JSON.parse((((joined.message?.result?.content as Array<{ text: string }>)[0]).text)) as { actor: { id: string } };
    const project = projects.getActiveProject()!;
    const applied = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'project_apply', arguments: { projectId: project.id, clientOperationId: 'contract-rename-1', label: 'Rename through MCP', operations: [{ kind: 'project.rename', name: 'MCP Song' }], commitMode: 'direct' } } }, sessionId);
    const applyPayload = JSON.parse((((applied.message?.result?.content as Array<{ text: string }>)[0]).text)) as { status: string; revision: number };
    expect(applyPayload).toMatchObject({ status: 'committed', revision: 1 });
    expect(projects.getActiveProject()).toMatchObject({ name: 'MCP Song', activity: [{ actor: { id: joinPayload.actor.id, kind: 'agent' } }] });

    const duplicate = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'project_apply', arguments: { projectId: project.id, clientOperationId: 'contract-rename-1', label: 'Rename through MCP', operations: [{ kind: 'project.rename', name: 'MCP Song' }], commitMode: 'direct' } } }, sessionId);
    expect(JSON.parse((((duplicate.message?.result?.content as Array<{ text: string }>)[0]).text))).toMatchObject({ status: 'duplicate', revision: 1 });
  });

  it('replays a selected durable trace through authenticated MCP with a deterministic non-mutating receipt', async () => {
    const { sessionId } = await initialize();
    const callTool = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      const content = response.message?.result?.content as Array<{ text: string }>;
      expect(content).toHaveLength(1);
      return JSON.parse(content[0].text) as T;
    };
    await callTool('session_manage', { action: 'join', name: 'Trace Replay Agent' });
    const project = projects.getActiveProject()!;
    const applied = await callTool<{ status: string; revision: number; transactionId: string }>('project_apply', {
      projectId: project.id,
      clientOperationId: 'public-trace-replay-fixture',
      label: 'Rename for public trace replay',
      operations: [{ kind: 'project.rename', name: 'Replay receipt song' }],
      commitMode: 'direct',
    });
    expect(applied).toMatchObject({ status: 'committed', revision: 1, transactionId: expect.stringMatching(/^tx_/) });
    const canonicalBefore = projects.getProject(project.id)!;
    const replayEvents: WorkspaceEvent[] = [];
    const onEvent = (event: WorkspaceEvent) => { if (event.type === 'trace-replay') replayEvents.push(structuredClone(event)); };
    projects.on('event', onEvent);

    try {
      const replay = await callTool<{
        version: number; status: string; projectId: string; transactionId: string; auditSha256: string;
        source: { resource: string; revision: number; outcome: string; operationCount: number; operationKinds: string[]; entrySha256: string; transactionSha256: string };
        replay: { mode: string; appliedOperations: number; progressEventCount: number; steps: Array<Record<string, unknown>> };
        canonical: { beforeRevision: number; afterRevision: number; beforeSha256: string; afterSha256: string; unchanged: boolean };
      }>('trace_replay', { projectId: project.id, transactionId: applied.transactionId });
      expect(replay).toMatchObject({
        version: 1,
        status: 'completed',
        projectId: project.id,
        transactionId: applied.transactionId,
        source: {
          resource: `aimuse://projects/${project.id}/trace`, revision: 1, outcome: 'committed',
          operationCount: 1, operationKinds: ['project.rename'], entrySha256: expect.stringMatching(/^[0-9a-f]{64}$/), transactionSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
        replay: {
          mode: 'non-mutating-visualization', appliedOperations: 0, progressEventCount: 2,
          steps: [{ index: 0, kind: 'project.rename', progressStart: 0, progressEnd: 1 }],
        },
        canonical: { beforeRevision: 1, afterRevision: 1, unchanged: true },
        auditSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      });
      expect(replay.canonical.beforeSha256).toBe(replay.canonical.afterSha256);
      expect(JSON.stringify(replay)).not.toContain('Replay receipt song');
      const { auditSha256, ...audit } = replay;
      expect(auditSha256).toBe(sha256Json(audit));
      expect(projects.getProject(project.id)).toEqual(canonicalBefore);
      const repeated = await callTool<typeof replay>('trace_replay', { projectId: project.id, transactionId: applied.transactionId });
      expect(repeated).toEqual(replay);
      expect(projects.getProject(project.id)).toEqual(canonicalBefore);
      expect(replayEvents).toEqual([
        { type: 'trace-replay', projectId: project.id, transactionId: applied.transactionId, progress: 0, status: 'playing' },
        { type: 'trace-replay', projectId: project.id, transactionId: applied.transactionId, progress: 1, status: 'completed' },
        { type: 'trace-replay', projectId: project.id, transactionId: applied.transactionId, progress: 0, status: 'playing' },
        { type: 'trace-replay', projectId: project.id, transactionId: applied.transactionId, progress: 1, status: 'completed' },
      ]);

      const missing = await callTool<{ error: string; projectId: string; transactionId: string }>('trace_replay', { projectId: project.id, transactionId: 'tx_missing_trace' });
      expect(missing).toMatchObject({ error: 'trace_transaction_not_found', projectId: project.id, transactionId: 'tx_missing_trace' });
      expect(replayEvents).toHaveLength(4);
      const closed = await callTool<{ error: string; projectId: string }>('trace_replay', { projectId: 'project_not_open', transactionId: applied.transactionId });
      expect(closed).toEqual({ error: 'no_open_project', projectId: 'project_not_open', next: { tool: 'project_manage', arguments: { action: 'list' }, guidance: 'List projects, then activate, open, or create one before retrying.' } });

      const invalid = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name: 'trace_replay', arguments: { projectId: project.id, transactionId: applied.transactionId, action: 'hidden-route' } } }, sessionId);
      expect(invalid.message?.error).toBeUndefined();
      expect(invalid.message?.result?.isError).toBe(true);
      expect(projects.getProject(project.id)).toEqual(canonicalBefore);

      replayEvents.length = 0;
      const findTrace = projects.findTrace.bind(projects);
      let traceReads = 0;
      const findSpy = vi.spyOn(projects, 'findTrace').mockImplementation(async (projectId, transactionId) => {
        const found = await findTrace(projectId, transactionId);
        traceReads += 1;
        return traceReads === 3 && found ? { ...found, label: 'injected trace drift' } : found;
      });
      try {
        const drifted = await callTool<{ error: string; projectId: string; transactionId: string }>('trace_replay', { projectId: project.id, transactionId: applied.transactionId });
        expect(drifted).toEqual({ error: 'trace_changed_during_replay', projectId: project.id, transactionId: applied.transactionId });
      } finally {
        findSpy.mockRestore();
      }
      expect(replayEvents).toEqual([
        { type: 'trace-replay', projectId: project.id, transactionId: applied.transactionId, progress: 0, status: 'playing' },
        { type: 'trace-replay', projectId: project.id, transactionId: applied.transactionId, progress: 1, status: 'completed' },
      ]);
      expect(projects.getProject(project.id)).toEqual(canonicalBefore);
    } finally {
      projects.off('event', onEvent);
    }
  });

  it('enforces human entity and time-range locks across authenticated sessions without blocking unrelated work', async () => {
    const first = await initialize();
    const second = await initialize();
    const callTool = async (sessionId: string, name: string, args: Record<string, unknown>): Promise<unknown> => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      const content = response.message?.result?.content as Array<{ text: string }>;
      expect(content).toHaveLength(1);
      return JSON.parse(content[0].text) as unknown;
    };
    const joinSession = async (sessionId: string, name: string) => {
      const payload = await callTool(sessionId, 'session_manage', { action: 'join', name }) as { actor: { id: string } };
      return payload.actor.id;
    };
    const firstActorId = await joinSession(first.sessionId, 'Locked Region Agent');
    const secondActorId = await joinSession(second.sessionId, 'Unrelated Edit Agent');
    expect(firstActorId).not.toBe(secondActorId);

    const project = projects.getActiveProject()!;
    const timelineTrack = project.tracks[project.trackOrder[0]];
    const masterTrack = project.tracks[project.trackOrder[1]];
    const clip: MidiClip = {
      ...entityBase('clip', HUMAN_ACTOR), kind: 'midi', trackId: timelineTrack.id, name: 'Lock range fixture', color: '#8b5cf6', startTick: 0, durationTicks: 960,
      muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' },
      loopEnabled: false, notes: {}, noteOrder: [], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [],
    };
    await expect(projects.apply({
      id: createId('tx'), clientOperationId: 'mcp-lock-fixture', projectId: project.id, actor: HUMAN_ACTOR,
      label: 'Seed lock fixture', createdAt: nowIso(), operations: [{ kind: 'clip.add', clip }], checkpointPolicy: 'none',
    }, HUMAN_ACTOR)).resolves.toMatchObject({ status: 'committed', revision: 1 });

    const entityLock = projects.acquireLock({ projectId: project.id, entityIds: [masterTrack.id] });
    const rangeLock = projects.acquireLock({ projectId: project.id, range: { trackId: timelineTrack.id, startTick: 960, endTick: 1_920 } });
    expect(entityLock).toMatchObject({ acquired: true, lockId: expect.any(String) });
    expect(rangeLock).toMatchObject({ acquired: true, lockId: expect.any(String) });
    expect(projects.holdLock(rangeLock.lockId!)).toMatchObject({ held: true, expiresAt: expect.any(String) });

    try {
      const observed = await callTool(first.sessionId, 'project_observe', { projectId: project.id, includeEditor: true }) as { editor: { locks: Array<Record<string, unknown>> } };
      expect(observed.editor.locks).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: rangeLock.lockId, projectId: project.id, phase: 'grace', range: { trackId: timelineTrack.id, startTick: 960, endTick: 1_920 }, expiresAt: expect.any(String) }),
      ]));
      const entityConflict = await callTool(first.sessionId, 'project_apply', {
        projectId: project.id, clientOperationId: 'mcp-entity-lock-conflict', label: 'Conflicting master edit', commitMode: 'direct',
        operations: [{ kind: 'track.update', trackId: masterTrack.id, changes: { gainDb: -3 }, expectedRevision: masterTrack.revision }],
      });
      expect(entityConflict).toEqual({
        status: 'locked', message: 'A human is actively editing this entity or timeline range.',
        conflict: { entityId: masterTrack.id, retryable: true },
      });

      const rangeConflict = await callTool(first.sessionId, 'project_apply', {
        projectId: project.id, clientOperationId: 'mcp-range-lock-conflict', label: 'Conflicting clip move', commitMode: 'direct',
        operations: [{ kind: 'clip.move', clipId: clip.id, trackId: timelineTrack.id, startTick: 1_200, expectedRevision: clip.revision }],
      });
      expect(rangeConflict).toEqual({
        status: 'locked', message: 'A human is actively editing this entity or timeline range.',
        conflict: { retryable: true },
      });

      const unrelated = await callTool(second.sessionId, 'project_apply', {
        projectId: project.id, clientOperationId: 'mcp-lock-unrelated-edit', label: 'Unrelated track edit', commitMode: 'direct',
        operations: [{ kind: 'track.update', trackId: timelineTrack.id, changes: { gainDb: -2 }, expectedRevision: timelineTrack.revision }],
      });
      expect(unrelated).toMatchObject({ status: 'committed', revision: 2 });
      expect(projects.getActiveProject()).toMatchObject({
        revision: 2,
        tracks: {
          [timelineTrack.id]: { gainDb: -2, revision: 1, updatedBy: secondActorId },
          [masterTrack.id]: { gainDb: masterTrack.gainDb, revision: masterTrack.revision },
        },
        clips: { [clip.id]: { startTick: clip.startTick, revision: clip.revision } },
      });
      projects.releaseLock(rangeLock.lockId!);
      const clipLock = projects.acquireLock({ projectId: project.id, entityIds: [clip.id] });
      expect(clipLock.acquired).toBe(true);
      try {
        const beforeCascade = projects.getActiveProject();
        const cascade = await callTool(first.sessionId, 'project_apply', {
          projectId: project.id, clientOperationId: 'mcp-protected-cascade', label: 'Delete parent of locked clip', commitMode: 'direct',
          operations: [{ kind: 'track.delete', trackId: timelineTrack.id, cascade: true, expectedRevision: 1 }],
        });
        expect(cascade).toMatchObject({ status: 'locked', conflict: { entityId: clip.id, retryable: true } });
        expect(projects.getActiveProject()).toEqual(beforeCascade);
      } finally { projects.releaseLock(clipLock.lockId!); }
    } finally {
      projects.releaseLock(entityLock.lockId!);
      projects.releaseLock(rangeLock.lockId!);
    }
    const afterRelease = await callTool(first.sessionId, 'session_manage', { action: 'inspect' }) as { locks: unknown[] };
    expect(afterRelease.locks).toEqual([]);
  });

  it('keeps job payloads and cancellation authority scoped to the owning session', async () => {
    const first = await initialize();
    const second = await initialize();
    const callTool = async (sessionId: string, name: string, args: Record<string, unknown>): Promise<unknown> => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      const content = response.message?.result?.content as Array<{ text: string }>;
      expect(content).toHaveLength(1);
      return JSON.parse(content[0].text) as unknown;
    };
    const joinSession = async (sessionId: string, name: string) => {
      const payload = await callTool(sessionId, 'session_manage', { action: 'join', name }) as { actor: { id: string } };
      return payload.actor.id;
    };
    const firstActorId = await joinSession(first.sessionId, 'Job Owner A');
    await joinSession(second.sessionId, 'Job Observer B');
    const timestamp = nowIso();
    const projectId = projects.getActiveProject()!.id;
    const ownerOnly = 'owner-a-private-payload-sentinel';
    const cancellable: AsyncJob = { id: 'job-owner-cancellable', ownerActorId: firstActorId, projectId, kind: 'analysis', status: 'running', progress: 0.4, message: 'Owner job running.', createdAt: timestamp, updatedAt: timestamp, cancellable: true, result: { ownerOnly } };
    const completed: AsyncJob = { id: 'job-owner-completed', ownerActorId: firstActorId, projectId, kind: 'analysis', status: 'completed', progress: 1, message: 'Owner job complete.', createdAt: timestamp, updatedAt: timestamp, cancellable: false, result: { ownerOnly, output: 'analysis-result' } };
    const approval: AsyncJob = { id: 'job-owner-approval', ownerActorId: firstActorId, projectId, kind: 'approval', status: 'waiting-for-user', progress: 0, message: 'Owner approval required.', createdAt: timestamp, updatedAt: timestamp, cancellable: true, approval: { kind: 'file-read', summary: 'Read owner fixture', request: { ownerOnly, path: join(root, 'owner-fixture.wav') }, expiresAt: new Date(Date.now() + 60_000).toISOString() } };
    projects.upsertJob(cancellable); projects.upsertJob(completed); projects.upsertJob(approval);

    const foreignList = await callTool(second.sessionId, 'job_manage', { action: 'list' });
    const foreignInspect = await callTool(second.sessionId, 'job_manage', { action: 'inspect', jobId: completed.id });
    const foreignWait = await callTool(second.sessionId, 'job_manage', { action: 'wait', jobId: cancellable.id, timeoutMs: 1 });
    const foreignDependency = await callTool(second.sessionId, 'job_manage', { action: 'approval-dependency', jobId: approval.id });
    const beforeForeignCancel = projects.getJob(cancellable.id);
    const foreignCancel = await callTool(second.sessionId, 'job_manage', { action: 'cancel', jobId: cancellable.id });
    expect(foreignList).toEqual([]);
    expect(foreignInspect).toEqual({ error: 'job_not_found' });
    expect(foreignWait).toEqual({ error: 'job_not_found' });
    expect(foreignDependency).toEqual({ error: 'job_not_found' });
    expect(foreignCancel).toEqual({ error: 'job_not_found' });
    expect(JSON.stringify([foreignList, foreignInspect, foreignWait, foreignDependency, foreignCancel])).not.toContain(ownerOnly);
    expect(projects.getJob(cancellable.id)).toEqual(beforeForeignCancel);

    const ownerList = await callTool(first.sessionId, 'job_manage', { action: 'list' }) as Array<{ id: string }>;
    expect(ownerList.map((job) => job.id).sort()).toEqual([approval.id, cancellable.id, completed.id].sort());
    const ownerInspect = await callTool(first.sessionId, 'job_manage', { action: 'inspect', jobId: completed.id });
    expect(ownerInspect).toMatchObject({ id: completed.id, status: 'completed', result: { ownerOnly, output: 'analysis-result' } });
    const ownerDependency = await callTool(first.sessionId, 'job_manage', { action: 'approval-dependency', jobId: approval.id });
    expect(ownerDependency).toMatchObject({ id: approval.id, status: 'waiting-for-user', dependency: { type: 'user-approval', approval: { request: { ownerOnly } } } });
    const ownerWait = await callTool(first.sessionId, 'job_manage', { action: 'wait', jobId: cancellable.id, timeoutMs: 0 });
    expect(ownerWait).toMatchObject({ id: cancellable.id, status: 'running' });
    const ownerCancel = await callTool(first.sessionId, 'job_manage', { action: 'cancel', jobId: cancellable.id });
    expect(ownerCancel).toMatchObject({ id: cancellable.id, status: 'cancelled', message: 'Cancelled.' });
    expect(projects.getJob(cancellable.id)).toMatchObject({ status: 'cancelled' });
    expect(await callTool(second.sessionId, 'job_manage', { action: 'list' })).toEqual([]);
  });

  it('keeps file approvals owner-private and records an authorized save as durable non-undoable actor audit', async () => {
    const allowedRoot = join(root, 'file-authority', 'allowed');
    const outsideRoot = join(root, 'file-authority', 'outside');
    await mkdir(allowedRoot, { recursive: true });
    await mkdir(outsideRoot, { recursive: true });
    const now = Date.now();
    const policy: AuthorityPolicy = {
      version: 1, id: 'mcp-file-authority', issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), maxRuntimeMinutes: 5,
      readRoots: [], writeRoots: [allowedRoot], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false,
    };
    await expect(authority.install(policy)).resolves.toEqual({ installed: true });

    const first = await initialize();
    const second = await initialize();
    const callTool = async (sessionId: string, name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      expect(response.message?.result?.isError).not.toBe(true);
      const content = response.message?.result?.content as Array<{ text: string }>;
      return { payload: JSON.parse(content[0].text) as Record<string, unknown>, result: response.message?.result };
    };
    const joinSession = async (sessionId: string, name: string) => ((await callTool(sessionId, 'session_manage', { action: 'join', name })).payload.actor as { id: string }).id;
    const firstActorId = await joinSession(first.sessionId, 'File Approval Owner');
    const secondActorId = await joinSession(second.sessionId, 'Authorized Saver');
    expect(firstActorId).not.toBe(secondActorId);

    const project = projects.getActiveProject()!;
    const initialRevision = project.revision;
    const initialActivity = project.activity;
    const privateSentinel = 'owner-only-outside-save-sentinel';
    const outsideTarget = join(outsideRoot, privateSentinel);
    const queued = (await callTool(first.sessionId, 'project_manage', { action: 'save', projectId: project.id, path: outsideTarget })).payload;
    const jobId = String(queued.jobId);
    expect(queued).toMatchObject({ jobId: expect.any(String), status: 'waiting-for-user', dependency: { type: 'user-approval', approval: { kind: 'file-write', request: { action: 'save', projectId: project.id, path: expect.stringContaining(privateSentinel) } } }, next: { tool: 'job_manage', humanRequired: true } });
    expect(projects.listJobs()).toHaveLength(1);
    expect(projects.listJobs(firstActorId)).toEqual([expect.objectContaining({ id: jobId, ownerActorId: firstActorId, status: 'waiting-for-user' })]);
    expect(projects.listJobs(secondActorId)).toEqual([]);
    expect(projects.snapshot().jobs).toEqual([expect.objectContaining({ id: jobId, approval: expect.any(Object) })]);
    expect(projects.snapshot(secondActorId).jobs).toEqual([]);
    await expect(access(outsideTarget)).rejects.toThrow();
    await expect(access(`${outsideTarget}.aimuse`)).rejects.toThrow();

    const ownerWait = (await callTool(first.sessionId, 'job_manage', { action: 'wait', jobId, timeoutMs: 0 })).payload;
    expect(ownerWait).toMatchObject({ id: jobId, status: 'waiting-for-user', dependency: { type: 'user-approval' }, next: { tool: 'job_manage', humanRequired: true } });
    const foreignTool = (await callTool(second.sessionId, 'job_manage', { action: 'inspect', jobId })).payload;
    expect(foreignTool).toEqual({ error: 'job_not_found' });

    const readJsonResource = async (sessionId: string, uri: string) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'resources/read', params: { uri } }, sessionId);
      const content = response.message?.result?.contents as Array<{ text: string }> | undefined;
      return { response, value: content ? JSON.parse(content[0].text) as unknown : undefined };
    };
    const ownerSessions = await readJsonResource(first.sessionId, 'aimuse://sessions');
    const foreignSessions = await readJsonResource(second.sessionId, 'aimuse://sessions');
    expect(ownerSessions.value).toMatchObject({ jobs: [expect.objectContaining({ id: jobId, dependency: expect.objectContaining({ type: 'user-approval' }) })] });
    expect(foreignSessions.value).toMatchObject({ jobs: [] });
    expect(JSON.stringify(foreignSessions.value)).not.toContain(privateSentinel);
    expect(JSON.stringify(foreignSessions.value)).not.toContain(jobId);

    const ownerResource = await readJsonResource(first.sessionId, `aimuse://jobs/${jobId}`);
    expect(ownerResource.value).toMatchObject({ id: jobId, dependency: { approval: { request: { path: expect.stringContaining(privateSentinel) } } } });
    const foreignResource = await readJsonResource(second.sessionId, `aimuse://jobs/${jobId}`);
    const missingResource = await readJsonResource(second.sessionId, 'aimuse://jobs/job-does-not-exist');
    expect(foreignResource.response.message?.error).toMatchObject({ code: missingResource.response.message?.error?.code, message: missingResource.response.message?.error?.message });
    expect(JSON.stringify(foreignResource.response.message?.error)).not.toContain(privateSentinel);
    expect(JSON.stringify(foreignResource.response.message?.error)).not.toContain(jobId);

    const approvedTarget = join(allowedRoot, 'session-b-owned-save');
    const saved = (await callTool(second.sessionId, 'project_manage', { action: 'save', projectId: project.id, path: approvedTarget })).payload;
    expect(saved).toMatchObject({ projectPath: expect.stringMatching(/session-b-owned-save\.aimuse$/i), warnings: [], audit: { version: 1, type: 'file.saved', projectId: project.id, actor: { id: secondActorId, kind: 'agent', name: 'Authorized Saver' }, outcome: 'succeeded', recordedAt: expect.any(String) } });
    const savedPath = String(saved.projectPath);
    await expect(access(join(savedPath, 'project.json'))).resolves.toBeUndefined();
    const persistedAudit = JSON.parse((await readFile(join(savedPath, 'activity', 'file-audit.jsonl'), 'utf8')).trim()) as Record<string, unknown>;
    expect(persistedAudit).toEqual(saved.audit);
    expect(JSON.stringify(persistedAudit)).not.toContain(savedPath);
    expect(JSON.stringify(persistedAudit)).not.toContain(privateSentinel);
    expect(projects.getActiveProject()).toMatchObject({ revision: initialRevision, dirty: false, activity: initialActivity });
    expect(projects.snapshot(secondActorId).canUndo).toBe(false);

    const observed = (await callTool(second.sessionId, 'project_observe', { projectId: project.id, includeFileAudit: true })).payload;
    expect(observed).toMatchObject({ revision: initialRevision, fileAudit: [persistedAudit] });
    expect(JSON.stringify(observed.fileAudit)).not.toContain(savedPath);
    expect(JSON.stringify(observed.fileAudit)).not.toContain(privateSentinel);
    expect(projects.listJobs()).toEqual([expect.objectContaining({ id: jobId, ownerActorId: firstActorId, status: 'waiting-for-user' })]);
    await expect(access(outsideTarget)).rejects.toThrow();
    await expect(access(`${outsideTarget}.aimuse`)).rejects.toThrow();
  });

  it('serializes approval-capable requests across actors without creating or leaking a competing job', async () => {
    const first = await initialize();
    const second = await initialize();
    const callTool = async (sessionId: string, name: string, args: Record<string, unknown>) => {
      const response = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'tools/call', params: { name, arguments: args } }, sessionId);
      expect(response.message?.error).toBeUndefined();
      const content = response.message?.result?.content as Array<{ text: string }>;
      return JSON.parse(content[0].text) as Record<string, unknown>;
    };
    await callTool(first.sessionId, 'session_manage', { action: 'join', name: 'Approval Owner A' });
    await callTool(second.sessionId, 'session_manage', { action: 'join', name: 'Approval Requester B' });
    const projectId = projects.getActiveProjectId()!;
    const firstDestination = join(root, 'approval-owner-private-midi');
    const rejectedDestination = join(root, 'approval-requester-private-dawproject');
    const laterDestination = join(root, 'approval-later-dawproject');
    const finalDestination = join(root, 'approval-final-stems');
    let maxWaiting = 0;
    projects.on('event', (event: WorkspaceEvent) => { if (event.type === 'job') maxWaiting = Math.max(maxWaiting, projects.listJobs().filter((job) => job.status === 'waiting-for-user').length); });

    const started = await callTool(first.sessionId, 'export_manage', { projectId, kind: 'midi', destination: firstDestination, overwrite: false });
    const firstJobId = String(started.jobId);
    expect(firstJobId).toMatch(/^export-/);
    const beforeRejectedCount = projects.listJobs().length;
    const rejected = await callTool(second.sessionId, 'export_manage', { projectId, kind: 'dawproject', destination: rejectedDestination, overwrite: false });
    expect(rejected).toMatchObject({ error: 'approval_pending', retryable: true, next: { humanRequired: true } });
    expect(rejected).not.toHaveProperty('jobId');
    expect(projects.listJobs()).toHaveLength(beforeRejectedCount);
    expect(JSON.stringify(rejected)).not.toContain(firstJobId);
    expect(JSON.stringify(rejected)).not.toContain(firstDestination);
    expect(JSON.stringify(rejected)).not.toContain(rejectedDestination);
    const crossToolRejected = await callTool(second.sessionId, 'transport_manage', { action: 'record', recordingSource: 'microphone' });
    expect(crossToolRejected).toMatchObject({ error: 'approval_pending', retryable: true, next: { humanRequired: true } });
    expect(crossToolRejected).not.toHaveProperty('jobId');
    expect(projects.listJobs()).toHaveLength(beforeRejectedCount);
    expect(JSON.stringify(crossToolRejected)).not.toContain(firstJobId);
    expect(JSON.stringify(crossToolRejected)).not.toContain(firstDestination);

    const waiting = await callTool(first.sessionId, 'job_manage', { action: 'wait', jobId: firstJobId, timeoutMs: 5_000 });
    expect(waiting).toMatchObject({ id: firstJobId, status: 'waiting-for-user', dependency: { type: 'user-approval' } });
    expect(projects.listJobs().filter((job) => job.status === 'waiting-for-user')).toHaveLength(1);
    expect(maxWaiting).toBe(1);

    expect(projects.resolveJob(firstJobId, 'allow-once')).toMatchObject({ status: 'queued' });
    const completed = await callTool(first.sessionId, 'job_manage', { action: 'wait', jobId: firstJobId, timeoutMs: 5_000 });
    expect(completed).toMatchObject({ id: firstJobId, status: 'completed' });
    await expect(access(`${firstDestination}.mid`)).resolves.toBeUndefined();

    const later = await callTool(second.sessionId, 'export_manage', { projectId, kind: 'dawproject', destination: laterDestination, overwrite: false });
    const laterJobId = String(later.jobId);
    expect(await callTool(second.sessionId, 'job_manage', { action: 'wait', jobId: laterJobId, timeoutMs: 5_000 })).toMatchObject({ id: laterJobId, status: 'waiting-for-user' });
    expect(await callTool(second.sessionId, 'job_manage', { action: 'cancel', jobId: laterJobId })).toMatchObject({ id: laterJobId, status: 'cancelled' });
    await expect(access(laterDestination)).rejects.toThrow();
    await expect(access(`${laterDestination}.dawproject`)).rejects.toThrow();

    const afterCancellation = await callTool(first.sessionId, 'export_manage', { projectId, kind: 'stems', destination: finalDestination, overwrite: false });
    const finalJobId = String(afterCancellation.jobId);
    expect(await callTool(first.sessionId, 'job_manage', { action: 'wait', jobId: finalJobId, timeoutMs: 5_000 })).toMatchObject({ id: finalJobId, status: 'waiting-for-user' });
    expect(await callTool(first.sessionId, 'job_manage', { action: 'cancel', jobId: finalJobId })).toMatchObject({ id: finalJobId, status: 'cancelled' });
    expect(maxWaiting).toBe(1);
    await expect(access(finalDestination)).rejects.toThrow();
  });

  it('reserves the 32-session capacity across genuinely parallel initializes and recovers it after MCP DELETE', async () => {
    const closes = new Map<string, number>();
    await restartHostWithLifecycleHooks({ sessionClosed: (reservationId) => closes.set(reservationId, (closes.get(reservationId) ?? 0) + 1) });
    const attempts = await Promise.all(Array.from({ length: 33 }, (_, index) => request({
      jsonrpc: '2.0', id: createRequestId(), method: 'initialize',
      params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: `parallel-${index}`, version: '1' } },
    })));
    const accepted = attempts.filter(({ response }) => response.status === 200);
    const rejected = attempts.filter(({ response }) => response.status === 503);
    expect(accepted).toHaveLength(32);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].response.headers.get('retry-after')).toBe('5');
    expect(rejected[0].message).toMatchObject({ error: 'session_limit' });
    const sessions = accepted.map(({ response }) => response.headers.get('mcp-session-id'));
    expect(sessions.every(Boolean)).toBe(true);
    expect(new Set(sessions).size).toBe(32);
    expect(closes.size).toBe(0);

    const removed = await fetch(url, { method: 'DELETE', headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'mcp-session-id': sessions[0]! } });
    expect([200, 202, 204]).toContain(removed.status);
    expect([...closes.values()]).toEqual([1]);
    expect((await initialize()).sessionId).toBeTruthy();
    expect([...closes.values()]).toEqual([1]);
  });

  it('releases failed and client-aborted initialize reservations and closes each unadopted session exactly once', async () => {
    const closes = new Map<string, number>();
    let failBeforeConnect = true;
    await restartHostWithLifecycleHooks({
      beforeConnect: async () => { if (failBeforeConnect) { failBeforeConnect = false; throw new Error('simulated session allocation failure'); } },
      sessionClosed: (reservationId) => closes.set(reservationId, (closes.get(reservationId) ?? 0) + 1),
    });
    const failed = await request({
      jsonrpc: '2.0', id: createRequestId(), method: 'initialize',
      params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'failed-allocation', version: '1' } },
    });
    expect(failed.response.status).toBe(500);
    expect(failed.response.headers.get('mcp-session-id')).toBeNull();
    expect([...closes.values()]).toEqual([1]);
    expect((await initialize()).sessionId).toBeTruthy();
    const rejected = await request({ jsonrpc: '2.0', id: createRequestId(), method: 'initialize', params: {} });
    expect(rejected.response.status).toBe(400);
    expect(rejected.response.headers.get('mcp-session-id')).toBeNull();
    expect(rejected.message?.error).toBeTruthy();
    expect([...closes.values()]).toEqual([1, 1]);

    let releaseInitialize!: () => void;
    let initializeEntered!: () => void;
    let abortObserved!: () => void;
    const initializeRelease = new Promise<void>((resolvePromise) => { releaseInitialize = resolvePromise; });
    const initializeStarted = new Promise<void>((resolvePromise) => { initializeEntered = resolvePromise; });
    const initializeAbortObserved = new Promise<void>((resolvePromise) => { abortObserved = resolvePromise; });
    let pauseNextInitialize = true;
    await restartHostWithLifecycleHooks({
      beforeInitializeHandle: async () => { if (pauseNextInitialize) { pauseNextInitialize = false; initializeEntered(); await initializeRelease; } },
      initializationAborted: () => abortObserved(),
      sessionClosed: (reservationId) => closes.set(reservationId, (closes.get(reservationId) ?? 0) + 1),
    });
    closes.clear();
    let abortingRequest!: ClientRequest;
    const aborted = new Promise<void>((resolvePromise) => {
      abortingRequest = httpRequest(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      }, (response) => { response.resume(); response.once('end', resolvePromise); });
      abortingRequest.once('error', () => resolvePromise());
      abortingRequest.once('close', () => resolvePromise());
      abortingRequest.end(JSON.stringify({ jsonrpc: '2.0', id: createRequestId(), method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'aborted-initialize', version: '1' } } }));
    });
    await initializeStarted;
    abortingRequest.destroy();
    await aborted;
    await initializeAbortObserved;
    releaseInitialize();
    const deadline = Date.now() + 2_000;
    while (!closes.size && Date.now() < deadline) await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
    expect([...closes.values()]).toEqual([1]);
    expect((await initialize()).sessionId).toBeTruthy();
  });

  it('invalidates and cleans a late allocation before repeated stop calls settle', async () => {
    const closes = new Map<string, number>();
    let releaseConnect!: () => void;
    let connectEntered!: () => void;
    const connectRelease = new Promise<void>((resolvePromise) => { releaseConnect = resolvePromise; });
    const connectStarted = new Promise<void>((resolvePromise) => { connectEntered = resolvePromise; });
    await restartHostWithLifecycleHooks({
      beforeConnect: async () => { connectEntered(); await connectRelease; },
      sessionClosed: (reservationId) => closes.set(reservationId, (closes.get(reservationId) ?? 0) + 1),
    });
    const initializing = fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: createRequestId(), method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'late-allocation', version: '1' } } }),
    });
    await connectStarted;
    let stopped = false;
    const firstStop = host.stop().then(() => { stopped = true; });
    const repeatedStop = host.stop();
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
    expect(stopped).toBe(false);
    expect([...closes.values()]).toEqual([1]);
    releaseConnect();
    await Promise.all([firstStop, repeatedStop]);
    await Promise.allSettled([initializing]);
    await host.stop();
    expect([...closes.values()]).toEqual([1]);
    expect(host.connection()).toMatchObject({ url: undefined, token: '' });
  });

  it('awaits and cleans a connected initialize that races with stop without adopting it', async () => {
    const closes = new Map<string, number>();
    let releaseInitialize!: () => void;
    let initializeEntered!: () => void;
    const initializeRelease = new Promise<void>((resolvePromise) => { releaseInitialize = resolvePromise; });
    const initializeStarted = new Promise<void>((resolvePromise) => { initializeEntered = resolvePromise; });
    await restartHostWithLifecycleHooks({
      beforeInitializeHandle: async () => { initializeEntered(); await initializeRelease; },
      sessionClosed: (reservationId) => closes.set(reservationId, (closes.get(reservationId) ?? 0) + 1),
    });
    const initializing = fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: createRequestId(), method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'stop-racing-initialize', version: '1' } } }),
    });
    await initializeStarted;
    let stopped = false;
    const stopping = host.stop().then(() => { stopped = true; });
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
    expect(stopped).toBe(false);
    expect([...closes.values()]).toEqual([1]);
    releaseInitialize();
    await stopping;
    await Promise.allSettled([initializing]);
    expect([...closes.values()]).toEqual([1]);
    expect(host.connection()).toMatchObject({ url: undefined, token: '' });
  });

  it('reauthenticates slow authenticated POST bodies against the live shutdown generation before routing', async () => {
    let armed = false;
    let admitted!: (generation: number) => void;
    const admittedGenerations: number[] = [];
    const armNextPost = () => new Promise<number>((resolvePromise) => { armed = true; admitted = resolvePromise; });
    await restartHostWithLifecycleHooks({
      requestAuthenticated: (method, pathname, generation) => {
        if (!armed || method !== 'POST' || pathname !== '/mcp') return;
        armed = false;
        admittedGenerations.push(generation);
        admitted(generation);
      },
    });

    const expectStoppedChunkedPost = async (firstChunk: string, finalChunk: string, sessionId?: string) => {
      const admittedRequest = armNextPost();
      const pending = beginChunkedPost(url, token, firstChunk, sessionId);
      await admittedRequest;
      const stopping = host.stop();
      pending.request.end(finalChunk);
      const result = await pending.response;
      expect(result.status).toBe(401);
      expect(result.headers['www-authenticate']).toContain('Bearer');
      expect(result.body).toBe('{"error":"invalid_token"}');
      expect(result.body).not.toContain(host.connection().instanceId);
      expect(result.body).not.toContain(host.connection().profileId);
      await stopping;
    };

    const existing = await initialize();
    await expectStoppedChunkedPost(
      `{"jsonrpc":"2.0","id":${createRequestId()},"method":"tools/`,
      'list","params":{}}',
      existing.sessionId,
    );

    url = (await host.start(token)).url;
    await expectStoppedChunkedPost(
      `{"jsonrpc":"2.0","id":${createRequestId()},"method":"init`,
      `ialize","params":{"protocolVersion":"${LATEST_PROTOCOL_VERSION}","capabilities":{},"clientInfo":{"name":"slow-initialize","version":"1"}}}`,
    );

    url = (await host.start(token)).url;
    await expectStoppedChunkedPost('{not-', 'json');
    expect(admittedGenerations).toHaveLength(3);
    expect(admittedGenerations[1]).toBeGreaterThan(admittedGenerations[0]);
    expect(admittedGenerations[2]).toBeGreaterThan(admittedGenerations[1]);

    const rotatedToken = Buffer.alloc(32, 0x76).toString('base64url');
    url = (await host.start(rotatedToken)).url;
    const stale = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: createRequestId(), method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'stale-after-restart', version: '1' } } }),
    });
    expect(stale.status).toBe(401);
    await expect(stale.text()).resolves.toBe('{"error":"invalid_token"}');
    const current = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${rotatedToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: createRequestId(), method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'fresh-after-restart', version: '1' } } }),
    });
    expect(current.status).toBe(200);
    expect(current.headers.get('mcp-session-id')).toBeTruthy();
  });

  it('rejects blank, invalid, wrong, and stale authority on every TCP route while stop is blocked', async () => {
    let releaseInitialize!: () => void;
    let initializeEntered!: () => void;
    const initializeRelease = new Promise<void>((resolvePromise) => { releaseInitialize = resolvePromise; });
    const initializeStarted = new Promise<void>((resolvePromise) => { initializeEntered = resolvePromise; });
    await restartHostWithLifecycleHooks({ beforeInitializeHandle: async () => { initializeEntered(); await initializeRelease; } });

    const stoppingUrl = url;
    const initializing = fetch(stoppingUrl, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: createRequestId(), method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'blocked-stop-authentication', version: '1' } } }),
    });
    await initializeStarted;
    let stopped = false;
    const stopping = host.stop().then(() => { stopped = true; });
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 0));
    expect(stopped).toBe(false);

    const wrongToken = Buffer.alloc(32, 0x75).toString('base64url');
    const authorities: Array<string | undefined> = [undefined, 'Bearer ', 'Bearer malformed', `Bearer ${wrongToken}`, `Bearer ${token}`];
    const routes: Array<{ path: string; method: string; body?: string }> = [
      { path: '/health', method: 'GET' },
      { path: '/mcp', method: 'OPTIONS' },
      { path: '/mcp', method: 'GET' },
      { path: '/mcp', method: 'POST', body: '{not-json' },
      { path: '/mcp', method: 'DELETE' },
      { path: '/not-a-route', method: 'GET' },
    ];

    try {
      for (const route of routes) {
        for (const authorization of authorities) {
          const response = await fetch(new URL(route.path, stoppingUrl), {
            method: route.method,
            headers: { ...(authorization === undefined ? {} : { authorization }), ...(route.body === undefined ? {} : { 'content-type': 'application/json' }) },
            ...(route.body === undefined ? {} : { body: route.body }),
          });
          expect(response.status, `${route.method} ${route.path} with ${authorization ?? '<absent>'}`).toBe(401);
          expect(response.headers.get('www-authenticate')).toContain('Bearer');
          const text = await response.text();
          expect(text).toBe('{"error":"invalid_token"}');
          expect(text).not.toContain('AIMuse Engine');
          expect(text).not.toContain(host.connection().instanceId);
          expect(text).not.toContain(host.connection().profileId);
        }
      }
    } finally {
      releaseInitialize();
      await Promise.allSettled([initializing, stopping]);
    }
    expect(stopped).toBe(true);
    expect(host.connection()).toMatchObject({ url: undefined, token: '' });
  });
});
