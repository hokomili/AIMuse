import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { NodeStreamableHTTPServerTransport, localhostHostValidation, localhostOriginValidation } from '@modelcontextprotocol/node';
import { createId, type Id, type Actor } from '@aimuse/core';
import { StudioCommands, jobSummary, MCP_GUIDE, type StudioCommandOptions } from './studio-commands';
import { isEphemeralMcpToken } from './mcp-ephemeral-authority';
const PORT_START = 48300; const PORT_END = 48331; const MAX_BODY = 4 * 1024 * 1024; const MAX_MCP_SESSIONS = 32; const SHOW_ACK_LIMIT = 64; const SHOW_ACK_RETENTION_MS = 5 * 60 * 1_000; const COLORS = ['#8b5cf6', '#06b6d4', '#f97316', '#10b981', '#ec4899', '#3b82f6'];
// SDK count: argument object keys plus array entries, recursively, before tool-specific validation.
// Leave room for combined 100,000-ID order captures and bulk MIDI within the separate 4 MiB/512-operation bounds.
const MAX_MCP_TOOL_INPUT_ELEMENTS = 1_000_000;
const SHOW_REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
interface McpSession { actor: Actor; mcp: McpServer; transport: NodeStreamableHTTPServerTransport; resourceSubscriptions: Set<string>; reservationId: string; closePromise?: Promise<void> }
interface PendingSessionReservation { id: string; generation: number; index: number; session?: McpSession; settled: Promise<void>; settle: () => void; released: boolean }
interface McpRequestAdmission { authority: string; generation: number }
interface PortFile { version: 1; preferredPort: number }
export type ShowAcknowledgementRejection = 'duplicate-request' | 'instance-mismatch' | 'malformed-request' | 'profile-mismatch' | 'window-error';
export interface ShowAcknowledgement { requestId: string; status: 'accepted' | 'pending' | 'rejected'; pid: number; instanceId: string; profileId: string; receivedAt: string; acknowledgedAt?: string; attempts: number; reason?: ShowAcknowledgementRejection }
class McpHttpError extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } }

function safeEqualAuthority(left: string, right: string): boolean {
  if (!isEphemeralMcpToken(left) || !isEphemeralMcpToken(right)) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
}
const SERVER_INSTRUCTIONS = 'Call aimuse_help(getting-started), then session_manage(join). Search aimuse_help(tasks, query), read project_observe(view: tracks), and write project_apply(score) in beats. Use createdProjectId from project_manage new even when another tab is active. Use project_manage/project_observe before edits, project_apply with a unique clientOperationId for content changes, trace_replay for a non-mutating visualization of a selected durable transaction, and job_manage for every returned jobId. Human approvals cannot be granted through MCP. Submit approval-capable requests one at a time: while one is being prepared or awaits a human, another fails with approval_pending and creates no job. File access is policy-gated; public job reads are owner-scoped. project_apply and history_manage mutation admission is fair and bounded; checkpoint/variant project_manage mutation admission shares the same lanes; plug-in parameter, preset, bypass, and remove mutation admission shares those lanes; WAV media analysis shares those lanes; audition/consolidation render-job creation shares them too. Retry only when a retryable queue response says to, and re-observe before issuing another non-idempotent history, checkpoint/variant, plug-in-device, or media action. AIMuse exposes native DAW editing and deterministic local tools; it has no generative-content provider tool or credential surface.';
export interface McpSessionLifecycleHooks {
  beforeConnect?: (reservationId: string) => Promise<void>;
  beforeInitializeHandle?: (reservationId: string) => Promise<void>;
  initializationAborted?: (reservationId: string) => void;
  sessionClosed?: (reservationId: string) => void;
  requestAuthenticated?: (method: string, pathname: string, generation: number) => void;
}
export interface McpHostOptions extends StudioCommandOptions {
  appVersion: string;
  profileId: string;
  portSettingsPath: string;
  sessionLifecycleHooks?: McpSessionLifecycleHooks;
}

export class McpHost {
  // The desktop owns one scheduler and approval queue across both transports.
  private readonly studio: StudioCommands;
  cancelJob(id: Id) { return this.studio.cancelJob(id); }
  stopAgents(projectId?: Id) { return this.studio.stopAgents(projectId); }
  cancelQueuedMutations(projectId?: Id) { return this.studio.cancelQueuedMutations(projectId); }
  renderProjectMedia(request: unknown) { return this.studio.renderProjectMedia(request); }

  private token = ''; private port?: number; private httpServer?: HttpServer; private readonly instanceId = randomUUID(); private readonly sessions = new Map<string, McpSession>(); private readonly sessionReservations = new Map<string, PendingSessionReservation>(); private sessionGeneration = 0; private sessionSequence = 0; private acceptingSessions = false; private stopPromise?: Promise<void>; private readonly showAcks = new Map<string, ShowAcknowledgement>(); private lastRevisions = new Map<Id, number>();
  constructor(private readonly options: McpHostOptions, private readonly shared?: StudioCommands) {
    this.studio = shared ?? new StudioCommands(options);
    options.projects.on('event', (event) => { if (event.type !== 'workspace') return; for (const project of event.snapshot.projects) if (this.lastRevisions.get(project.id) !== project.revision) { this.lastRevisions.set(project.id, project.revision); void this.notifyProject(project.id, project.revision); } });
  }

  async start(token: string): Promise<{ port: number; url: string; instanceId: string; profileId: string }> { if (!isEphemeralMcpToken(token)) throw new Error('MCP requires a fresh 32-byte engine-lifetime bearer token.'); if (this.httpServer || this.acceptingSessions) throw new Error('AIMuse MCP is already running.'); this.stopPromise = undefined; this.acceptingSessions = false; const generation = ++this.sessionGeneration; this.token = token; const preferred = await this.readPreferredPort(); const ports = [preferred, ...Array.from({ length: PORT_END - PORT_START + 1 }, (_, index) => PORT_START + index)].filter((value, index, values) => value >= PORT_START && value <= PORT_END && values.indexOf(value) === index); let failure: unknown; for (const port of ports) try { await this.listen(port); if (generation !== this.sessionGeneration) { await this.closeHttpServer(this.httpServer); this.httpServer = undefined; throw new Error('AIMuse MCP start was cancelled.'); } this.port = port; this.acceptingSessions = true; try { await mkdir(resolve(this.options.portSettingsPath, '..'), { recursive: true }); await import('./persistence').then(({ atomicWriteFile }) => atomicWriteFile(this.options.portSettingsPath, `${JSON.stringify({ version: 1, preferredPort: port } satisfies PortFile)}\n`)); } catch { /* Port preference is non-secret convenience state, never a listener prerequisite. */ } return { port, url: `http://127.0.0.1:${port}/mcp`, instanceId: this.instanceId, profileId: this.options.profileId }; } catch (error) { failure = error; if (generation !== this.sessionGeneration) break; } this.acceptingSessions = false; this.token = ''; throw failure instanceof Error ? failure : new Error('No AIMuse MCP port is available.'); }
  connection(): { url?: string; token: string; instanceId: string; profileId: string } { return { url: this.port ? `http://127.0.0.1:${this.port}/mcp` : undefined, token: this.token, instanceId: this.instanceId, profileId: this.options.profileId }; }
  beginShowAcknowledgement(requestId: string): boolean {
    if (!SHOW_REQUEST_ID.test(requestId)) return false;
    const normalized = requestId.toLowerCase();
    const existing = this.showAcks.get(normalized);
    if (existing) {
      existing.status = 'rejected'; existing.reason = 'duplicate-request'; existing.attempts += 1; existing.acknowledgedAt = new Date().toISOString();
      return false;
    }
    this.pruneShowAcknowledgements();
    if (this.showAcks.size >= SHOW_ACK_LIMIT) return false;
    this.showAcks.set(normalized, { requestId: normalized, status: 'pending', pid: process.pid, instanceId: this.instanceId, profileId: this.options.profileId, receivedAt: new Date().toISOString(), attempts: 1 });
    return true;
  }
  completeShowAcknowledgement(requestId: string, status: 'accepted' | 'rejected', reason?: ShowAcknowledgementRejection): boolean {
    if (!SHOW_REQUEST_ID.test(requestId) || (status === 'accepted' && reason !== undefined) || (status === 'rejected' && reason === undefined)) return false;
    const acknowledgement = this.showAcks.get(requestId.toLowerCase());
    if (!acknowledgement || acknowledgement.status !== 'pending' || acknowledgement.attempts !== 1) return false;
    acknowledgement.status = status; acknowledgement.acknowledgedAt = new Date().toISOString();
    if (reason) acknowledgement.reason = reason;
    return true;
  }
  showAcknowledgements(): ShowAcknowledgement[] { return [...this.showAcks.values()].map((acknowledgement) => ({ ...acknowledgement })); }
  async stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.acceptingSessions = false;
    this.sessionGeneration += 1;
    const server = this.httpServer;
    this.httpServer = undefined;
    this.port = undefined;
    this.token = '';
    this.stopPromise = (async () => {
      if (!this.shared) this.studio.cancelQueuedMutations();
      const committed = [...this.sessions.values()];
      this.sessions.clear();
      const reservations = [...this.sessionReservations.values()];
      await Promise.all([
        ...committed.map((session) => this.closeSession(session)),
        ...reservations.flatMap((reservation) => reservation.session ? [this.closeSession(reservation.session)] : []),
      ]);
      await Promise.all(reservations.map((reservation) => reservation.settled));
      await this.closeHttpServer(server);
      if (!this.shared) this.studio.clearPending();
      this.showAcks.clear();
    })();
    return this.stopPromise;
  }
  private pruneShowAcknowledgements(now = Date.now()): void {
    for (const [requestId, acknowledgement] of this.showAcks) {
      if (acknowledgement.status === 'pending' || !acknowledgement.acknowledgedAt) continue;
      const acknowledgedAt = Date.parse(acknowledgement.acknowledgedAt);
      if (Number.isFinite(acknowledgedAt) && acknowledgedAt <= now - SHOW_ACK_RETENTION_MS) this.showAcks.delete(requestId);
    }
  }

  private async listen(port: number): Promise<void> { const validateHost = localhostHostValidation(); const validateOrigin = localhostOriginValidation(); const server = createServer((request, response) => { if (!validateHost(request, response) || !validateOrigin(request, response)) return; response.setHeader('cache-control', 'no-store'); response.setHeader('x-content-type-options', 'nosniff'); void this.handleRequest(request, response).catch((error) => { const status = error instanceof McpHttpError ? error.status : 500; const code = error instanceof McpHttpError ? error.code : 'mcp_request_failed'; if (!response.headersSent) response.writeHead(status, { 'content-type': 'application/json' }); if (!response.writableEnded) response.end(JSON.stringify({ error: code, message: error instanceof Error ? error.message : 'MCP request failed.' })); }); }); await new Promise<void>((resolvePromise, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolvePromise); }); this.httpServer = server; }
  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${this.port ?? PORT_START}`);
    const authorization = request.headers.authorization ?? '';
    const offeredAuthority = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    const admission = this.admitRequest(offeredAuthority);
    if (!admission) {
      this.rejectUnauthorized(response);
      return;
    }
    this.options.sessionLifecycleHooks?.requestAuthenticated?.(request.method ?? 'GET', url.pathname, admission.generation);
    if (url.pathname === '/health' && request.method === 'GET') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ name: 'AIMuse Engine', version: this.options.appVersion, status: 'ok', pid: process.pid, instanceId: this.instanceId, profileId: this.options.profileId, showAcknowledgements: this.showAcknowledgements(), uiRequired: false, audio: this.options.audio.status() }));
      return;
    }
    if (url.pathname !== '/mcp') { response.writeHead(404, { 'content-type': 'application/json' }); response.end('{"error":"not_found"}'); return; }
    if (request.method === 'OPTIONS') { response.writeHead(204, { allow: 'GET, POST, DELETE, OPTIONS' }); response.end(); return; }
    let bodyBytes: Buffer | undefined;
    try {
      bodyBytes = request.method === 'POST' ? await this.readBodyBytes(request) : undefined;
    } catch (error) {
      if (!this.requireActiveAdmission(admission, response)) return;
      throw error;
    }
    if (!this.requireActiveAdmission(admission, response)) return;
    const body = bodyBytes === undefined ? undefined : this.parseBody(bodyBytes);
    const header = request.headers['mcp-session-id']; const sessionId = Array.isArray(header) ? header[0] : header;
    let session = sessionId ? this.sessions.get(sessionId) : undefined;
    let reservation: PendingSessionReservation | undefined;
    let requestAborted = request.aborted || (response.destroyed && !response.writableFinished);
    const markRequestAborted = () => { if (requestAborted) return; requestAborted = true; if (reservation) this.options.sessionLifecycleHooks?.initializationAborted?.(reservation.id); };
    const markResponseClosed = () => { if (!response.writableFinished) markRequestAborted(); };
    request.once('aborted', markRequestAborted);
    request.socket.once('close', markRequestAborted);
    response.once('close', markResponseClosed);
    try {
      if (!session) {
        const method = body && typeof body === 'object' && 'method' in body ? (body as { method?: unknown }).method : undefined;
        if (request.method !== 'POST' || method !== 'initialize') { response.writeHead(sessionId ? 404 : 400, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: sessionId ? 'unknown_session' : 'initialization_required' })); return; }
        if (!this.requireActiveAdmission(admission, response)) return;
        reservation = this.reserveSession();
        if (!reservation) { response.writeHead(503, { 'content-type': 'application/json', 'retry-after': '5' }); response.end('{"error":"session_limit"}'); return; }
        session = await this.createSession(reservation);
        if (!this.requireActiveAdmission(admission, response)) return;
        this.assertReservationActive(reservation, requestAborted);
        await this.options.sessionLifecycleHooks?.beforeInitializeHandle?.(reservation.id);
        if (!this.requireActiveAdmission(admission, response)) return;
        this.assertReservationActive(reservation, requestAborted);
      }
      if (request.method === 'DELETE' && sessionId) {
        if (!this.requireActiveAdmission(admission, response)) return;
        try { await session.transport.handleRequest(request, response, body); }
        finally { if (this.sessions.get(sessionId) === session) this.sessions.delete(sessionId); await this.closeSession(session); }
        return;
      }
      if (!this.requireActiveAdmission(admission, response)) return;
      await session.transport.handleRequest(request, response, body);
      if (reservation) {
        if (!this.requestAdmissionIsActive(admission)) return;
        this.assertReservationActive(reservation, requestAborted);
        const assigned = session.transport.sessionId;
        if (!assigned) throw new McpHttpError(400, 'initialization_failed', 'MCP initialization did not establish a session.');
        if (this.sessions.has(assigned)) throw new McpHttpError(409, 'session_collision', 'MCP assigned a duplicate session identity.');
        this.adoptReservation(reservation, assigned, session);
      }
    } finally {
      request.off('aborted', markRequestAborted);
      request.socket.off('close', markRequestAborted);
      response.off('close', markResponseClosed);
      if (reservation && !reservation.released) {
        if (session) await this.closeSession(session);
        this.releaseReservation(reservation);
      }
    }
  }
  private admitRequest(offeredAuthority: string): McpRequestAdmission | undefined {
    const authority = this.token;
    const generation = this.sessionGeneration;
    if (!this.acceptingSessions || !safeEqualAuthority(offeredAuthority, authority)) return undefined;
    return { authority, generation };
  }
  private requestAdmissionIsActive(admission: McpRequestAdmission): boolean { return this.acceptingSessions && admission.generation === this.sessionGeneration && safeEqualAuthority(admission.authority, this.token); }
  private requireActiveAdmission(admission: McpRequestAdmission, response: ServerResponse): boolean { if (this.requestAdmissionIsActive(admission)) return true; this.rejectUnauthorized(response); return false; }
  private rejectUnauthorized(response: ServerResponse): void { response.writeHead(401, { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="AIMuse MCP"' }); response.end('{"error":"invalid_token"}'); }
  private async readBodyBytes(request: IncomingMessage): Promise<Buffer> { const chunks: Buffer[] = []; let bytes = 0; for await (const chunk of request) { const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); bytes += value.byteLength; if (bytes > MAX_BODY) throw new McpHttpError(413, 'body_too_large', 'MCP body exceeds 4 MiB.'); chunks.push(value); } return Buffer.concat(chunks); }
  private parseBody(bytes: Buffer): unknown { if (!bytes.byteLength) return undefined; try { return JSON.parse(bytes.toString('utf8')); } catch { throw new McpHttpError(400, 'invalid_json', 'MCP request body is not valid JSON.'); } }
  private reserveSession(): PendingSessionReservation | undefined {
    if (!this.acceptingSessions || this.sessions.size + this.sessionReservations.size >= MAX_MCP_SESSIONS) return undefined;
    let settle!: () => void;
    const reservation: PendingSessionReservation = { id: randomUUID(), generation: this.sessionGeneration, index: this.sessionSequence++, settled: new Promise<void>((resolvePromise) => { settle = resolvePromise; }), settle, released: false };
    this.sessionReservations.set(reservation.id, reservation);
    return reservation;
  }
  private reservationIsActive(reservation: PendingSessionReservation): boolean { return this.acceptingSessions && reservation.generation === this.sessionGeneration && this.sessionReservations.get(reservation.id) === reservation && !reservation.released; }
  private assertReservationActive(reservation: PendingSessionReservation, requestAborted = false): void {
    if (requestAborted) throw new McpHttpError(400, 'initialization_aborted', 'MCP initialization was aborted by the client.');
    if (!this.reservationIsActive(reservation)) throw new McpHttpError(503, 'server_stopping', 'AIMuse MCP is stopping.');
  }
  private releaseReservation(reservation: PendingSessionReservation): void {
    if (reservation.released) return;
    reservation.released = true;
    if (this.sessionReservations.get(reservation.id) === reservation) this.sessionReservations.delete(reservation.id);
    reservation.settle();
  }
  private adoptReservation(reservation: PendingSessionReservation, sessionId: string, session: McpSession): void {
    this.assertReservationActive(reservation);
    this.sessionReservations.delete(reservation.id);
    this.sessions.set(sessionId, session);
    reservation.released = true;
    reservation.settle();
  }
  private async createSession(reservation: PendingSessionReservation): Promise<McpSession> {
    const index = reservation.index;
    const session: McpSession = { actor: { id: createId('agent'), kind: 'agent', name: `Agent ${index + 1}`, color: COLORS[index % COLORS.length] }, mcp: undefined as unknown as McpServer, transport: new NodeStreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() }), resourceSubscriptions: new Set(), reservationId: reservation.id };
    session.mcp = this.buildServer(session);
    reservation.session = session;
    try {
      await this.options.sessionLifecycleHooks?.beforeConnect?.(reservation.id);
      this.assertReservationActive(reservation);
      await session.mcp.connect(session.transport);
      this.assertReservationActive(reservation);
      return session;
    } catch (error) {
      await this.closeSession(session);
      throw error;
    }
  }
  private closeSession(session: McpSession): Promise<void> {
    if (!session.closePromise) session.closePromise = (async () => {
      session.resourceSubscriptions.clear();
      this.studio.disconnectActor(session.actor.id);
      this.options.sessionLifecycleHooks?.sessionClosed?.(session.reservationId);
      await session.mcp.close().catch(() => undefined);
    })();
    return session.closePromise;
  }
  private async closeHttpServer(server: HttpServer | undefined): Promise<void> { if (server) await new Promise<void>((resolvePromise) => server.close(() => resolvePromise())); }

  private buildServer(session: McpSession): McpServer {
    const server = new McpServer({ name: 'aimuse', version: this.options.appVersion }, { maxToolInputElements: MAX_MCP_TOOL_INPUT_ELEMENTS, capabilities: { resources: { subscribe: true, listChanged: true }, tools: { listChanged: true } }, instructions: SERVER_INSTRUCTIONS }); const projects = this.options.projects;
    server.server.setRequestHandler('resources/subscribe', async (request) => { session.resourceSubscriptions.add(request.params.uri); return {}; });
    server.server.setRequestHandler('resources/unsubscribe', async (request) => { session.resourceSubscriptions.delete(request.params.uri); return {}; });
    server.registerResource('Open AIMuse projects', 'aimuse://projects', { title: 'Open AIMuse projects', mimeType: 'application/json' }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(projects.snapshot(session.actor.id).projects) }] }));
    server.registerResource('AIMuse sessions', 'aimuse://sessions', { title: 'Collaboration presence and reader-owned jobs', description: 'Shared authenticated presence plus job summaries owned by this exact MCP session only.', mimeType: 'application/json' }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify({ presence: projects.getMcpInfo().sessions, jobs: projects.listJobs(session.actor.id).map(jobSummary) }) }] }));
    server.registerResource('AIMuse plug-in catalog', 'aimuse://plugins', { title: 'VST3 and CLAP catalog', mimeType: 'application/json' }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(this.options.plugins.list()) }] }));
    server.registerResource('AIMuse MCP guide', 'aimuse://guide', { title: 'Complete AIMuse MCP guide', description: 'Optional full workflow, privacy, authority, job and discovery guidance.', mimeType: 'text/markdown' }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: MCP_GUIDE }] }));
    const manifest = new ResourceTemplate('aimuse://projects/{id}/manifest', { list: undefined }); server.registerResource('AIMuse project manifest', manifest, { title: 'Project manifest', mimeType: 'application/json' }, async (uri, variables) => { const project = projects.getProject(String(variables.id)); if (!project) throw new Error('Project is not open.'); return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify({ format: project.format, schemaVersion: project.schemaVersion, id: project.id, revision: project.revision, name: project.name, kind: project.kind, dirty: project.dirty, sampleRate: project.settings.sampleRate, tracks: Object.keys(project.tracks).length, clips: Object.keys(project.clips).length, assets: Object.keys(project.assets).length }) }] }; });
    const snapshot = new ResourceTemplate('aimuse://projects/{id}/snapshot', { list: undefined }); server.registerResource('AIMuse project snapshot', snapshot, { title: 'Canonical project snapshot', mimeType: 'application/json' }, async (uri, variables) => { const project = projects.getProject(String(variables.id)); if (!project) throw new Error('Project is not open.'); return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(project) }] }; });
    const changes = new ResourceTemplate('aimuse://projects/{id}/changes/{revision}', { list: undefined }); server.registerResource('AIMuse revision changes', changes, { title: 'Revision changes', mimeType: 'application/json' }, async (uri, variables) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(projects.getChanges(String(variables.id), Number(variables.revision))) }] }));
    const trace = new ResourceTemplate('aimuse://projects/{id}/trace', { list: undefined }); server.registerResource('AIMuse transaction trace', trace, { title: 'Durable transaction trace', mimeType: 'application/x-ndjson' }, async (uri, variables) => ({ contents: [{ uri: uri.href, mimeType: 'application/x-ndjson', text: (await projects.listTrace(String(variables.id))).map((entry) => JSON.stringify(entry)).join('\n') }] }));
    const jobs = new ResourceTemplate('aimuse://jobs/{id}', { list: undefined }); server.registerResource('AIMuse job', jobs, { title: 'Reader-owned job status', description: 'Owner-only job detail; foreign IDs are indistinguishable from missing IDs.', mimeType: 'application/json' }, async (uri, variables) => { const job = projects.getJob(String(variables.id)); if (!job || job.ownerActorId !== session.actor.id) throw new Error('Job does not exist.'); return { contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(jobSummary(job)) }] }; });
    const media = new ResourceTemplate('aimuse://projects/{projectId}/media/{assetId}', { list: undefined });
    server.registerResource('AIMuse analysis or audition media', media, { title: 'Analysis/audition media', mimeType: 'application/octet-stream' },
      async (uri, variables) => ({ contents: [{ uri: uri.href, ...await this.studio.observationMedia(String(variables.projectId), String(variables.assetId)) }] }));

    for (const [name, { spec, run }] of this.studio.commands(session.actor)) {
      server.registerTool(name, spec, async (input) => ({ ...await run(input) }));
    }
    return server;
  }

  private async notifyProject(projectId: Id, revision: number): Promise<void> { const uris = [`aimuse://projects/${projectId}/manifest`, `aimuse://projects/${projectId}/snapshot`, `aimuse://projects/${projectId}/changes/${Math.max(0, revision - 1)}`]; for (const session of this.sessions.values()) await Promise.allSettled(uris.filter((uri) => session.resourceSubscriptions.has(uri)).map((uri) => session.mcp.server.sendResourceUpdated({ uri }))); }
  private async readPreferredPort(): Promise<number> { try { const value = JSON.parse(await readFile(this.options.portSettingsPath, 'utf8')) as PortFile; return value.version === 1 ? value.preferredPort : PORT_START; } catch { return PORT_START; } }
}
