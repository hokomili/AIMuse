import { createHash } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LATEST_PROTOCOL_VERSION, type McpServer } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createTrack, HUMAN_ACTOR, nowIso, projectOperationSchema } from '@aimuse/core';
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

interface Rpc { result?: Record<string, unknown>; error?: unknown }

async function fixture(name: string) {
  const base = process.env.AIMUSE_RC2_EVIDENCE_ROOT;
  const root = base ? join(resolve(base), name) : await mkdtemp(join(tmpdir(), `aimuse-rc2-${name}-`));
  if (base) await mkdir(root);
  const audio = new AudioEngineController(), start = vi.spyOn(audio, 'start');
  const projects = new ProjectService({ appVersion: '0.1.0-rc.2', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
  await projects.initialize();
  const authority = new AuthorityManager();
  expect(await authority.install({ version: 1, id: name, issuedAt: nowIso(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), maxRuntimeMinutes: 60, readRoots: [root], writeRoots: [root], overwritePaths: [], pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false })).toEqual({ installed: true });
  const exports = new ExportManager(projects, audio, authority);
  const media = new MediaManager(join(root, 'managed'), projects, authority);
  const plugins = new PluginManager(join(root, 'plugins.json'), undefined, projects, authority);
  await plugins.initialize();
  const host = new McpHost({ appVersion: '0.1.0-rc.2', profileId: 'B'.repeat(64), portSettingsPath: join(root, 'mcp-port.json'), cacheRoot: join(root, 'managed'), projects, audio, authority, media, plugins, exports });
  const token = createHash('sha256').update(`RC2 owned ${root}`).digest('base64url');
  const { url } = await host.start(token);
  let id = 0;
  async function request(method: string, params: unknown, sessionId?: string) {
    const response = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(sessionId ? { 'mcp-session-id': sessionId } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    const body = await response.text();
    const message = (response.headers.get('content-type')?.includes('text/event-stream') ? body.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5))).at(-1) : JSON.parse(body || '{}')) as Rpc;
    expect(response.status).toBe(200);
    expect(message.error).toBeUndefined();
    return { response, message };
  }
  async function initialize(name: string) {
    const initialized = await request('initialize', { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name, version: '1' } });
    const sessionId = initialized.response.headers.get('mcp-session-id')!;
    expect(sessionId).toBeTruthy();
    const notified = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': sessionId }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    await notified.text();
    expect(notified.status).toBe(202);
    return sessionId;
  }
  async function tool(session: string, name: string, args: Record<string, unknown>) {
    const result = (await request('tools/call', { name, arguments: args }, session)).message.result!;
    expect(result.isError).not.toBe(true);
    return (result.structuredContent as { data: Record<string, unknown> }).data;
  }
  return { root, audio, start, projects, host, url, token, request, initialize, tool, media };
}

function rpcMessages(response: Response, text: string): Rpc[] {
  if (response.headers.get('content-type')?.includes('text/event-stream')) return text.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5)) as Rpc);
  const parsed = JSON.parse(text) as Rpc | Rpc[];
  return Array.isArray(parsed) ? parsed : [parsed];
}

// Independent policy expectation. Fixed fixture sizes stay bounded if a regression changes production configuration.
const EXPECTED_TOOL_ELEMENT_BUDGET = 1_000_000;

function budgetMetrics(name: string, args: unknown) {
  const json = JSON.stringify(args);
  let elements = -1; // JSON reviver visits every property/array entry, plus the root wrapper once.
  JSON.parse(json, (_key, value: unknown) => { elements += 1; return value; });
  const result = { name, bytes: Buffer.byteLength(json), elements };
  console.info('MCP_BUDGET_METRICS', JSON.stringify(result));
  return result;
}

it('enforces nested element counting at the exact budget before SDK schema validation and execution', async () => {
  const f = await fixture('sdk-tool-element-boundary');
  try {
    const session = await f.initialize('RC2 element boundary');
    const server = (f.host as unknown as { sessions: Map<string, { mcp: McpServer }> }).sessions.get(session)!.mcp;
    const validation = vi.fn();
    const execute = vi.fn(() => ({ content: [{ type: 'text' as const, text: 'accepted' }] }));
    server.registerTool('test_budget_probe', { inputSchema: z.object({ payload: z.unknown() }).superRefine(() => { validation(); }) }, execute);
    // Eight fixed entries: root payload(1), payload keys(2), pairs entries(2), flag(1), nested null/string entries(2).
    // Scalar values and string length add nothing. The other entries are the padding array's items.
    const exact = { payload: { pairs: [{ flag: true }, [null, 'label'.repeat(256)]], padding: new Array(EXPECTED_TOOL_ELEMENT_BUDGET - 8).fill(0) } };
    expect(budgetMetrics('exact nested budget', exact).elements).toBe(EXPECTED_TOOL_ELEMENT_BUDGET);
    const accepted = (await f.request('tools/call', { name: 'test_budget_probe', arguments: exact }, session)).message.result!;
    expect(accepted).toMatchObject({ content: [{ text: 'accepted' }] });
    expect(accepted.isError).not.toBe(true);
    expect(validation).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    const excessive = { payload: { ...exact.payload, extra: 0 } };
    expect(budgetMetrics('one nested key over budget', excessive).elements).toBe(EXPECTED_TOOL_ELEMENT_BUDGET + 1);
    const refused = (await f.request('tools/call', { name: 'test_budget_probe', arguments: excessive }, session)).message.result!;
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain('more than the maximum of 1000000 elements');
    expect(validation).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect((await f.request('ping', {}, session)).message.result).toEqual({});
    expect(f.start).not.toHaveBeenCalled();
  } finally { await f.host.stop(); }
});

it.each(['project_apply', 'media_manage', 'session_manage'] as const)('refuses excessive %s arguments without workspace, job, approval or presence effects', async name => {
  const f = await fixture(`sdk-tool-elements-${name}`);
  try {
    const session = await f.initialize('RC2 no-effects budget');
    const project = f.projects.getActiveProject()!;
    const args = name === 'project_apply'
      ? { projectId: project.id, clientOperationId: 'budget-refusal', label: 'Must not apply', operations: [{ kind: 'project.rename', name: 'Must not change' }], padding: new Array(EXPECTED_TOOL_ELEMENT_BUDGET - 7).fill(0) }
      : name === 'media_manage'
        ? { action: 'import', projectId: project.id, paths: [join(f.root, 'unread.wav')], padding: new Array(EXPECTED_TOOL_ELEMENT_BUDGET - 4).fill(0) }
        : { action: 'join', name: 'Must not join', padding: new Array(EXPECTED_TOOL_ELEMENT_BUDGET - 2).fill(0) };
    const metrics = budgetMetrics(`excessive ${name}`, args);
    expect(metrics.elements).toBe(EXPECTED_TOOL_ELEMENT_BUDGET + 1);
    expect(metrics.bytes).toBeLessThan(4 * 1024 * 1024 - 1_024);
    const before = { project: structuredClone(project), history: f.projects.getChanges(project.id, 0), jobs: f.projects.listJobs(HUMAN_ACTOR.id), presence: f.projects.getMcpInfo().sessions };
    const apply = vi.spyOn(f.projects, 'apply'), jobs = vi.spyOn(f.projects, 'upsertJob'), presence = vi.spyOn(f.projects, 'updatePresence'), imports = vi.spyOn(f.media, 'importPaths');
    const refused = (await f.request('tools/call', { name, arguments: args }, session)).message.result!;
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain('more than the maximum of 1000000 elements');
    expect(JSON.stringify(refused).length).toBeLessThan(512);
    expect(apply).not.toHaveBeenCalled(); expect(jobs).not.toHaveBeenCalled(); expect(presence).not.toHaveBeenCalled(); expect(imports).not.toHaveBeenCalled();
    expect({ project: f.projects.getActiveProject(), history: f.projects.getChanges(project.id, 0), jobs: f.projects.listJobs(HUMAN_ACTOR.id), presence: f.projects.getMcpInfo().sessions }).toEqual(before);
    expect((await f.request('ping', {}, session)).message.result).toEqual({});
    expect((await f.tool(session, 'project_observe', { projectId: project.id })).revision).toBe(project.revision);
    expect(f.start).not.toHaveBeenCalled();
  } finally { await f.host.stop(); }
});

it('admits six maximum-size guarded order captures without weakening Core validation', async () => {
  const f = await fixture('sdk-large-order-captures');
  try {
    const session = await f.initialize('RC2 large order captures');
    const ids = Array.from({ length: 100_000 }, (_, index) => index.toString(36));
    const operations = Array.from({ length: 6 }, (_, index) => ({ kind: 'track.move', trackId: ids[index], index, expectedRevision: 0, expectedDestinationOrder: ids }));
    for (const operation of operations) expect(projectOperationSchema('track.move').safeParse(operation).success).toBe(true);
    const args = { projectId: f.projects.getActiveProject()!.id, clientOperationId: 'large-order-captures', label: 'Captured large project order', operations };
    const metrics = budgetMetrics('six 100000-ID order captures', args);
    expect(metrics.elements).toBeGreaterThan(600_000);
    expect(metrics.elements).toBeLessThan(EXPECTED_TOOL_ELEMENT_BUDGET);
    expect(metrics.bytes).toBeLessThan(4 * 1024 * 1024 - 1_024);
    const before = structuredClone(f.projects.getActiveProject());
    const result = await f.tool(session, 'project_apply', args);
    // This tiny fixture has no such tracks: ordinary Core conflict is preserved, rather than an SDK budget refusal.
    expect(result.status).toBe('conflict');
    expect(f.projects.getActiveProject()).toEqual(before);
    expect(f.start).not.toHaveBeenCalled();
  } finally { await f.host.stop(); }
});

it('commits a supported 512-operation call containing a large valid MIDI clip', async () => {
  const f = await fixture('sdk-large-midi-call');
  try {
    const session = await f.initialize('RC2 large musical request');
    const project = f.projects.getActiveProject()!;
    const track = createTrack('midi', 'Budget melody', '#8b5cf6', HUMAN_ACTOR);
    const timestamp = nowIso();
    const entity = (id: string) => ({ id, revision: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: HUMAN_ACTOR.id, updatedBy: HUMAN_ACTOR.id });
    const noteOrder = Array.from({ length: 10_000 }, (_, index) => `n${index}`);
    const notes = Object.fromEntries(noteOrder.map((id, index) => [id, { ...entity(id), startTick: index * 120, durationTicks: 120, pitch: 48 + index % 24, velocity: 0.75, releaseVelocity: 0.5, channel: 0, probability: 1 }]));
    const clip = { ...entity('budget-midi-clip'), kind: 'midi', trackId: track.id, name: 'Ten thousand notes', color: '#8b5cf6', startTick: 0, durationTicks: 1_200_000, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes, noteOrder, controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    expect(projectOperationSchema('clip.add').safeParse({ kind: 'clip.add', clip }).success).toBe(true);
    const operations = [{ kind: 'track.add', track }, ...Array.from({ length: 510 }, (_, index) => ({ kind: 'project.rename', name: `Musical edit ${index}` })), { kind: 'clip.add', clip }];
    expect(operations).toHaveLength(512);
    const args = { projectId: project.id, clientOperationId: 'large-musical-call', label: 'Large supported musical edit', operations };
    const metrics = budgetMetrics('512 operations and 10000 notes', args);
    expect(metrics.elements).toBeGreaterThan(150_000);
    expect(metrics.elements).toBeLessThan(EXPECTED_TOOL_ELEMENT_BUDGET);
    expect(metrics.bytes).toBeLessThan(4 * 1024 * 1024 - 1_024);
    const result = await f.tool(session, 'project_apply', args);
    expect(result, JSON.stringify(result)).toMatchObject({ status: 'committed' });
    const installed = f.projects.getActiveProject()!.clips[clip.id];
    expect(installed.kind).toBe('midi');
    if (installed.kind !== 'midi') throw new Error('Expected the committed MIDI clip.');
    expect(installed.noteOrder).toEqual(noteOrder);
    expect(Object.keys(installed.notes)).toHaveLength(10_000);
    expect(installed.notes.n9999).toMatchObject({ startTick: 9999 * 120, durationTicks: 120, pitch: 48 + 9999 % 24, velocity: 0.75 });
    expect(f.start).not.toHaveBeenCalled();
  } finally { await f.host.stop(); }
});

it('retains the 512-path import approval boundary without starting source reads', async () => {
  const f = await fixture('sdk-large-import-request');
  try {
    const session = await f.initialize('RC2 large import request');
    const project = structuredClone(f.projects.getActiveProject()!);
    const paths = Array.from({ length: 512 }, (_, index) => resolve(f.root, '..', 'unapproved-fixture-inputs', `${index}.wav`));
    const args = { action: 'import', projectId: project.id, paths };
    expect(budgetMetrics('512 import paths', args).elements).toBe(515);
    const imports = vi.spyOn(f.media, 'importPaths');
    const started = await f.tool(session, 'media_manage', args);
    expect(typeof started.jobId).toBe('string');
    expect(await f.tool(session, 'job_manage', { action: 'inspect', jobId: started.jobId })).toMatchObject({ status: 'waiting-for-user' });
    expect(imports).not.toHaveBeenCalled();
    expect(f.projects.getActiveProject()).toEqual(project);
    await f.tool(session, 'job_manage', { action: 'cancel', jobId: started.jobId });
    expect(imports).not.toHaveBeenCalled();
    expect(f.start).not.toHaveBeenCalled();
  } finally { await f.host.stop(); }
});

it('retains the authenticated four-MiB body boundary and a usable session after refusal', async () => {
  const f = await fixture('sdk-http-body');
  try {
    const session = await f.initialize('RC2 bounded body');
    const before = structuredClone(f.projects.getActiveProject());
    const post = (body: string, authorized = true) => fetch(f.url, { method: 'POST', headers: { ...(authorized ? { authorization: `Bearer ${f.token}` } : {}), 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': session }, body });
    const ping = JSON.stringify({ jsonrpc: '2.0', id: 700, method: 'ping' });
    const boundary = ping + ' '.repeat(4 * 1024 * 1024 - Buffer.byteLength(ping));
    expect(Buffer.byteLength(boundary)).toBe(4 * 1024 * 1024);
    const unauthorized = await post(boundary + ' ', false);
    expect(unauthorized.status).toBe(401);
    await expect(unauthorized.json()).resolves.toEqual({ error: 'invalid_token' });
    const accepted = await post(boundary);
    expect(accepted.status).toBe(200);
    expect(rpcMessages(accepted, await accepted.text())).toEqual([{ jsonrpc: '2.0', id: 700, result: {} }]);
    const refused = await post(boundary + ' ');
    expect(refused.status).toBe(413);
    await expect(refused.json()).resolves.toMatchObject({ error: 'body_too_large' });
    expect((await f.request('ping', {}, session)).message.result).toEqual({});
    expect(f.projects.getActiveProject()).toEqual(before);
    expect(f.start).not.toHaveBeenCalled();
  } finally { await f.host.stop(); }
});

it('accepts one hundred RPC messages and rejects the entire oversized batch before mutation', async () => {
  const f = await fixture('sdk-http-batch');
  try {
    const session = await f.initialize('RC2 bounded batch');
    await f.tool(session, 'session_manage', { action: 'join', name: 'Original batch actor' });
    const before = structuredClone(f.projects.getActiveProject());
    const presence = f.projects.getMcpInfo().sessions;
    const post = (body: unknown) => fetch(f.url, { method: 'POST', headers: { authorization: `Bearer ${f.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': session }, body: JSON.stringify(body) });
    const batch = Array.from({ length: 100 }, (_, index) => ({ jsonrpc: '2.0', id: 1_000 + index, method: 'ping' }));
    const accepted = await post(batch);
    expect(accepted.status).toBe(200);
    expect(rpcMessages(accepted, await accepted.text())).toEqual(batch.map(({ id }) => ({ jsonrpc: '2.0', id, result: {} })));
    const refused = await post([{ jsonrpc: '2.0', id: 2_000, method: 'tools/call', params: { name: 'session_manage', arguments: { action: 'join', name: 'Rejected batch actor' } } }, ...batch]);
    expect(refused.status).toBe(400);
    await expect(refused.json()).resolves.toMatchObject({ error: { code: -32600, message: 'Invalid Request: Batch must not exceed 100 messages' } });
    expect(f.projects.getMcpInfo().sessions).toEqual(presence);
    expect(f.projects.getActiveProject()).toEqual(before);
    expect((await f.request('ping', {}, session)).message.result).toEqual({});
    expect(f.start).not.toHaveBeenCalled();
  } finally { await f.host.stop(); }
});

it.each(['content-length', 'chunked'] as const)('bounds SDK-owned %s body reads before handler dispatch', async framing => {
  const limit = 1_024;
  const handler = vi.fn(async (request: Request) => Response.json({ bytes: Buffer.byteLength(await request.text()) }));
  const server = createServer(toNodeHandler({ fetch: handler }, { maxRequestBodySize: limit }));
  await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address() as AddressInfo;
  function post(body: string) {
    return new Promise<{ status: number; body: string }>((resolveResponse, reject) => {
      const request = httpRequest({ host: '127.0.0.1', port, method: 'POST', headers: { 'content-type': 'application/json', ...(framing === 'content-length' ? { 'content-length': Buffer.byteLength(body) } : { 'transfer-encoding': 'chunked' }) } }, response => {
        const chunks: Buffer[] = [];
        response.on('data', chunk => chunks.push(Buffer.from(chunk)));
        response.on('end', () => resolveResponse({ status: response.statusCode!, body: Buffer.concat(chunks).toString('utf8') }));
        response.on('error', reject);
      });
      request.on('error', reject);
      for (let offset = 0; offset < body.length; offset += 256) request.write(body.slice(offset, offset + 256));
      request.end();
    });
  }
  try {
    const refused = await post(' '.repeat(limit + 1));
    expect(refused.status).toBe(413);
    expect(handler).not.toHaveBeenCalled();
    const accepted = await post(' '.repeat(limit));
    expect(accepted.status).toBe(200);
    expect(JSON.parse(accepted.body)).toEqual({ bytes: limit });
    expect(handler).toHaveBeenCalledTimes(1);
  } finally {
    await new Promise<void>((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
  }
});

it('keeps updated SDK discovery, validation and verified WAV save/reopen device-free', async () => {
  const f = await fixture('sdk-wav');
  try {
    const unauthorized = await fetch(f.url.replace('/mcp', '/health'));
    expect(unauthorized.status).toBe(401); await unauthorized.text();
    const session = await f.initialize('RC2 dependency integration');
    const tools = (await f.request('tools/list', {}, session)).message.result!.tools as Array<{ name: string; inputSchema: unknown }>;
    expect(tools).toHaveLength(12);
    expect(JSON.stringify(tools.find(tool => tool.name === 'export_manage')?.inputSchema)).toContain('non-WAV master/stem/SFX-batch requests fail');
    const help = await f.tool(session, 'aimuse_help', { topic: 'rendering' });
    expect(JSON.stringify(help)).toContain('WAV');
    const before = f.projects.getActiveProject()!;
    const invalid = (await f.request('tools/call', { name: 'project_apply', arguments: { projectId: before.id, operations: 'not-an-array' } }, session)).message.result!;
    expect(invalid.isError).toBe(true);
    expect(f.projects.getActiveProject()).toEqual(before);
    const source = join(f.root, 'owned.wav');
    const bytes = encodeFloat32Wav([Float32Array.from({ length: 128 }, (_, i) => Math.sin(i / 5) / 4)], 48_000);
    await writeFile(source, bytes);
    const imported = await f.tool(session, 'media_manage', { action: 'import', projectId: before.id, paths: [source] });
    expect(imported.imported).toHaveLength(1);
    expect(imported.warnings).toEqual([]);
    const asset = Object.values(f.projects.getActiveProject()!.assets)[0];
    expect(asset).toMatchObject({ mimeType: 'audio/wav', byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), sampleRate: 48_000, channels: 1, durationSamples: 128 });
    const destination = join(f.root, 'saved.aimuse');
    await f.tool(session, 'project_manage', { action: 'save', projectId: before.id, path: destination });
    await f.tool(session, 'project_manage', { action: 'open', path: destination });
    const reopened = f.projects.getActiveProject()!;
    expect(reopened.id).toBe(before.id);
    expect(reopened.assets[asset.id]).toMatchObject({ id: asset.id, sha256: asset.sha256, byteLength: bytes.length, sampleRate: 48_000, channels: 1, durationSamples: 128 });
    expect((await readFile(source)).equals(bytes)).toBe(true);
    expect(f.start).not.toHaveBeenCalled();
    await writeFile(join(f.root, 'result.json'), JSON.stringify({ tools: tools.map(t => t.name), sourceSha256: asset.sha256, project: reopened, nativeStarts: f.start.mock.calls.length }, null, 2));
  } finally { await f.host.stop(); }
});

it('keeps updated SDK sessions and failed export jobs owner-isolated', async () => {
  const f = await fixture('sdk-owners');
  try {
    const a = await f.initialize('RC2 owner A'), b = await f.initialize('RC2 owner B');
    expect(a).not.toBe(b);
    await f.tool(a, 'session_manage', { action: 'join', name: 'RC2 owner A' });
    await f.tool(b, 'session_manage', { action: 'join', name: 'RC2 owner B' });
    const project = f.projects.getActiveProject()!, destination = join(f.root, 'unsupported-output');
    const started = await f.tool(a, 'export_manage', { projectId: project.id, kind: 'sfx-batch', destination, format: 'mp3' });
    expect(typeof started.jobId).toBe('string');
    const jobId = String(started.jobId);
    const job = await f.tool(a, 'job_manage', { action: 'wait', jobId, timeoutMs: 1_000 });
    expect(job).toMatchObject({ id: jobId, status: 'failed', error: { code: 'unsupported-audio-render', retryable: false } });
    expect(await f.tool(b, 'job_manage', { action: 'inspect', jobId })).toEqual(await f.tool(b, 'job_manage', { action: 'inspect', jobId: 'missing-job' }));
    expect(await f.tool(b, 'job_manage', { action: 'inspect', jobId })).toMatchObject({ error: 'job_not_found' });
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(f.projects.getActiveProject()).toEqual(project);
    expect(f.start).not.toHaveBeenCalled();
    await writeFile(join(f.root, 'result.json'), JSON.stringify({ job, foreignEqualsMissing: true, nativeStarts: f.start.mock.calls.length }, null, 2));
  } finally { await f.host.stop(); }
});
