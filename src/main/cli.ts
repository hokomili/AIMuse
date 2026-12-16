import { standardInput } from './stdio-input';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { createId, type Actor, type AsyncJob } from '@aimuse/core';
import { CLI_HELP, MAX_INPUT, parseCli, parseJson, type Launch, type Request } from './cli-arguments';
import { StudioCommands, jobSummary } from './studio-commands';
import { AudioTrimRequestSchema } from './audio-source-trim';
import { GrooveTemplateRequestSchema } from '../common/groove-templates';
import { RetainedExportReportRequestSchema } from '../common/export-reports';
import { captureRetainedVariantInspectionRequest } from '../common/retained-variant-inspection';
import { StudioRuntime } from './studio-runtime';
import { atomicWriteFile } from './persistence';
import { connectLiveCli, liveState } from './live-cli';
import { readAuthorityPolicyFile } from './authority-policy-file';
import { AuthorityManager } from './authority-manager';
import { defaultOutput } from './project-output';
import { nativeExecutableName } from './platform';

interface CliOptions { sourceEntry?: string; version: string; nativeDirectory: string; playbackRenderWorker?: string }
type Fields = Record<string, unknown>;
export type Reply = { ok: boolean; data?: unknown; error?: string; message?: string; audio?: unknown; next?: unknown };
const requestSchema = z.object({
  command: z.string().trim().min(1), args: z.record(z.string(), z.unknown()).default({}),
  id: z.union([z.string(), z.number()]).optional(), wait: z.boolean().optional(),
}).strict();

const names = new Map(Object.entries({
  project: 'project_manage', inspect: 'project_observe', apply: 'project_apply',
  help: 'aimuse_help', presence: 'session_manage', transport: 'transport_manage',
  media: 'media_manage', plugin: 'plugin_manage', history: 'history_manage',
  export: 'export_manage', job: 'job_manage', replay: 'trace_replay',
}));
const projects = ['new', 'list', 'activate', 'open', 'save', 'close', 'checkpoint', 'branch', 'compare', 'merge', 'discard-branch', 'pack', 'unpack'];
const edits = ['starter', 'transform', 'score'];
function target(name: string) {
  if (projects.includes(name)) return 'project_manage';
  if (edits.includes(name)) return 'project_apply';
  if (name === 'undo' || name === 'redo') return 'history_manage';
  return names.get(name) ?? name;
}

function failure(error: unknown): Reply {
  return { ok: false, error: error instanceof z.ZodError ? 'invalid_arguments' : 'command_failed',
    message: error instanceof Error ? error.message : String(error) };
}

const empty = z.object({}).strict();
const projectId = z.string().min(1).optional();
const assetRequest = z.object({ projectId, assetId: z.string().min(1) }).strict();
const localSchemas = new Map<string, z.ZodType>([
  ['status', empty], ['session', requestSchema], ['groove', GrooveTemplateRequestSchema],
  ['report', RetainedExportReportRequestSchema], ['asset', assetRequest], ['waveform', assetRequest],
  ['trim', AudioTrimRequestSchema], ['retained', z.object({ projectId, variantId: z.string().min(1) }).strict()],
  ['trace', z.object({ projectId, limit: z.number().int().positive().max(10000).optional() }).strict()],
  ['restore', z.object({ projectId, checkpointId: z.string().min(1) }).strict()],
]);
const terminal = (job: AsyncJob) => ['completed','failed','cancelled'].includes(job.status);
const pending = (job: AsyncJob) => job.status === 'waiting-for-user';

export class CliSession {
  private readonly actor: Actor = { id: createId('agent'), kind: 'agent', name: 'AIMuse CLI', color: '#0d9488' };
  private readonly service;
  private readonly commands;
  private readonly activeFile?: string;
  private disconnected = false;

  constructor(private readonly runtime: StudioRuntime, private readonly launch?: Launch, shared?: StudioCommands) {
    this.service = shared ?? new StudioCommands(runtime.commandOptions());
    this.commands = this.service.commands(this.actor);
    if (launch) this.activeFile = join(launch.workspace, 'active-project');
  }

  static live(runtime: StudioRuntime, studio: StudioCommands) {
    const session = new CliSession(runtime, undefined, studio);
    const ready = session.join();
    return {
      async receive(line: string) {
        try {
          await ready;
          return await session.execute(requestSchema.parse(parseJson(line)));
        } catch (error) { return failure(error); }
      },
      disconnect() {
        session.disconnected = true;
        studio.disconnectActor(session.actor.id);
      },
    };
  }

  private join() {
    return this.commands.get('session_manage')!.run({
      action: 'join', name: this.actor.name, client: { product: this.launch ? 'Standalone CLI' : 'Live CLI' },
    });
  }

  async start() {
    if (!this.launch || !this.activeFile) throw new Error('Only standalone sessions start a runtime.');
    if (this.launch.trust.length || this.launch.overwrite.length) {
      const start = Date.now();
      const installed = await this.runtime.authority.install({
        version: 1, id: 'cli-' + randomUUID(), issuedAt: new Date(start).toISOString(),
        expiresAt: new Date(start + 86_400_000).toISOString(), maxRuntimeMinutes: 1440,
        readRoots: this.launch.trust, writeRoots: this.launch.trust, overwritePaths: this.launch.overwrite,
        pluginAllowlist: [], allowMicrophone: false, allowMidiInput: false, allowMidiOutput: false,
      });
      if (!installed.installed) throw new Error(installed.reason);
    }
    await this.runtime.start();
    const selected = await readFile(this.activeFile, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return undefined;
    });
    const p = this.runtime.projects;
    if (selected && p.getProject(selected) && selected !== p.getActiveProjectId()) await p.activate(selected, this.actor.id);
    await this.join();
  }

  private async settle(job: AsyncJob): Promise<AsyncJob> {
    while (!terminal(job) && !pending(job)) {
      if (this.disconnected) throw new Error('CLI disconnected while the app owns the job.');
      await new Promise(resolve => setTimeout(resolve, 40));
      const next = this.runtime.projects.getJob(job.id);
      if (!next || next.ownerActorId !== this.actor.id) throw new Error('Lost ownership of job ' + job.id);
      job = next;
    }
    return job;
  }

  async stop() {
    const p = this.runtime.projects;
    try {
      for (const job of p.listJobs(this.actor.id)) {
        if (terminal(job)) continue;
        const last = await this.settle(job);
        if (pending(last)) this.service.cancelJob(last.id);
      }
      p.removePresence(this.actor.id);
    } finally { await this.runtime.stop(); }
  }

  async execute({ command, args, wait = true }: Request): Promise<Reply> {
    if (this.disconnected) throw new Error('CLI disconnected.');
    const [verb, action, ...rest] = command.split(/\s+/);
    if (rest.length) throw new Error('Use a command and optional action. Pass fields in args.');
    const p = this.runtime.projects;
    const active = p.getActiveProjectId();
    if (command === 'help getting-started' || (command === 'help' && (!Object.keys(args).length || args.topic === 'getting-started'))) {
      const allowed = command === 'help' ? z.object({ topic: z.literal('getting-started').optional() }).strict() : empty;
      allowed.parse(args);
      return { ok: true, data: { usage: CLI_HELP } };
    }
    if (command === 'status') {
      empty.parse(args);
      return { ok: true, data: { live: !this.launch, actorId: this.actor.id, engine: this.runtime.status(), activeProjectId: active, projects: p.snapshot(this.actor.id).projects } };
    }
    if (command === 'commands' || command === 'tools') {
      empty.parse(args);
      const entries = [...names].map(([name, key]) => {
        const spec = this.commands.get(key)!.spec;
        const schema = z.toJSONSchema(spec.inputSchema, { io: 'input' });
        return { name, key, description: spec.description, fields: Object.keys(schema.properties ?? {}), actions: schema.oneOf };
      });
      return { ok: true, data: entries, next: { local: ['schema', ...localSchemas.keys()] } };
    }
    if (command === 'schema') {
      const { name } = z.object({ name: z.string() }).strict().parse(args);
      const schema = localSchemas.get(name === 'stream' ? 'session' : name) ?? this.commands.get(target(name))?.spec.inputSchema;
      if (!schema) throw new Error('Unknown command. Use commands to list available schemas.');
      return { ok: true, data: z.toJSONSchema(schema, { io: 'input' }) };
    }
    if (verb === 'groove' || verb === 'report') {
      if (action && args.action !== undefined) throw new Error('Duplicate action.');
      const input = action ? { ...args, action } : args;
      if (verb === 'report' && input.action === 'keep' &&
        (typeof input.jobId !== 'string' || p.getJob(input.jobId)?.ownerActorId !== this.actor.id)) {
        throw new Error('Export job is unavailable to this actor.');
      }
      const library = verb === 'groove' ? this.runtime.grooveTemplates : this.runtime.exportReports;
      return resultReply(await library.manage(input));
    }
    if (localSchemas.has(command)) {
      if (command === 'session') throw new Error('A session cannot start another session.');
      const id = z.string().min(1).parse(args.projectId ?? active);
      const project = p.getProject(id);
      if (!project) throw new Error('Project is not open.');
      const request = localSchemas.get(command)!.parse({ ...args, projectId: id }) as Fields;
      switch (command) {
        case 'asset': return resultReply(await this.service.observationMedia(id, String(request.assetId)));
        case 'waveform': return resultReply(await this.runtime.media.waveform(id, String(request.assetId)));
        case 'trim': return resultReply(await this.runtime.media.findSourceTrim(request));
        case 'retained': return resultReply(await p.inspectRetainedVariant(
          await captureRetainedVariantInspectionRequest(project, String(request.variantId))));
        case 'trace': return resultReply(await p.listTrace(id, request.limit as number | undefined));
        case 'restore':
          if (!this.launch) throw new Error('Restore a whole live project in the editor to protect unsaved edits.');
          return resultReply(await p.restoreCheckpoint(id, String(request.checkpointId), this.actor));
      }
    }

    const key = target(verb);
    const handler = this.commands.get(key);
    if (!handler) throw new Error('Unknown command ' + verb + '. Use commands to see the available commands.');
    const input = { ...args };
    if (projects.includes(verb) || ['undo', 'redo'].includes(verb)) {
      if (action || input.action !== undefined) throw new Error('Action already specified.');
      input.action = verb;
    } else if (action) {
      const field = key === 'project_observe' ? 'view' : ['aimuse_help','export_manage'].includes(key) ? (key === 'aimuse_help' ? 'topic' : 'kind') : 'action';
      if (input[field] !== undefined) throw new Error('Duplicate ' + field);
      input[field] = action;
    }
    if (key === 'project_apply') {
      if (edits.includes(verb) && !Object.hasOwn(input, verb)) {
        const body: Fields = {};
        const common = ['projectId','variantId','commitMode','preview','previewAt','label','clientOperationId'];
        for (const field of Object.keys(input)) if (!common.includes(field)) { body[field] = input[field]; delete input[field]; }
        input[verb] = body;
      }
      if (input.projectId === undefined) input.projectId = active;
      if (!input.projectId) throw new Error('Create or open a project before editing.');
      if (input.clientOperationId === undefined) input.clientOperationId = createId('intent');
      if (input.label === undefined) input.label = 'CLI ' + verb;
    }
    if (key === 'trace_replay' && input.projectId === undefined) input.projectId = active;
    if (!this.launch && key === 'project_manage' && input.action === 'close' && input.force) {
      throw new Error('Discard unsaved changes in the editor.');
    }
    const validated = await handler.spec.inputSchema.parseAsync(input);
    const result = await handler.run(validated);
    if (this.activeFile && active !== p.getActiveProjectId()) {
      try { await atomicWriteFile(this.activeFile, p.getActiveProjectId() ?? ''); }
      catch (error) {
        return { ok: false, error: 'selection_not_saved', data: result.structuredContent.data,
          message: 'The command ran but the selection could not be saved. Check list before retrying. ' + String(error) };
      }
    }
    const { data, next } = result.structuredContent;
    const audio = result.content.filter(c => c.type === 'audio');
    if (key !== 'job_manage' && data && typeof data === 'object' && 'jobId' in data && typeof data.jobId === 'string') {
      const job = p.getJob(data.jobId);
      if (!job || job.ownerActorId !== this.actor.id) throw new Error('Job is unavailable.');
      const last = wait ? await this.settle(job) : job;
      if (pending(last)) {
        if (!this.launch) return { ok: false, error: 'approval_required',
          message: 'Waiting for a person in AIMuse. The request is pending. Do not resubmit it.',
          data: { ...jobSummary(last), jobId: last.id, request: last.approval } };
        this.service.cancelJob(last.id);
        return { ok: false, error: 'approval_required', message: 'No human approval channel in this session. Check path grants, overwrite permission and policy. The pending request was cancelled.',
          data: { jobId: last.id, request: last.approval } };
      }
      return resultReply(jobSummary(last));
    }
    // Keep the default reply small. The full active document is available with inspect.
    let payload = data;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const fields: Fields = { ...data };
      if (next) delete fields.next;
      if (key === 'project_manage' && 'activeProject' in fields) {
        for (const field of ['activeProject', 'mcp', 'plugins', 'jobs']) delete fields[field];
      }
      payload = fields;
    }
    const suggestion = next && { command: next.tool, args: next.arguments, guidance: next.guidance };
    return { ...resultReply(payload), next: suggestion, ...(audio.length ? { audio } : {}) };
  }
}

function resultReply(data: unknown): Reply {
  const value = data as Fields | null;
  const incomplete = (Array.isArray(value?.opened) && !value.opened.length) ||
    (Array.isArray(value?.imported) && !value.imported.length);
  const failed = incomplete || value?.error || value?.closed === false || value?.ok === false ||
    ['conflict','busy','failed','cancelled','partial','rejected','locked','engine-error'].includes(String(value?.status));
  return { ok: !failed, data, ...(failed ? { error: String(value?.error ?? value?.code ?? value?.status ?? 'request_refused') } : {}) };
}

// A reader can close stdout before a reply ends, as `aimuse tools | Select-Object -First 1` did on Windows. The write
// then fails in its callback and again as the stream's 'error' event, which unhandled is an uncaught exception and,
// in Electron, a main-process error dialog. No later reply can reach the reader, so the command sends nothing more.
const CLOSED_OUTPUT_EXIT = 141;
const READER_GONE = ['EPIPE', 'EOF', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END'];
const standardOutput: { watched: boolean; closed: boolean; error?: Error } = { watched: false, closed: false };
class OutputClosed extends Error {}

function readerGone(error: unknown) {
  if (READER_GONE.includes(String((error as NodeJS.ErrnoException | undefined)?.code))) standardOutput.closed = true;
  return standardOutput.closed;
}

function watchStandardOutput() {
  if (standardOutput.watched) return;
  standardOutput.watched = true;
  // Both stay attached until the process exits, since a failed write's 'error' event follows its callback. Any other
  // stdout error fails the next reply. stderr is the last channel, so a failure there has nowhere to be reported.
  process.stdout.on('error', error => { if (!readerGone(error)) standardOutput.error ??= error; });
  process.stderr.on('error', () => undefined);
}

function note(text: string) {
  return new Promise<void>(done => process.stderr.write(`AIMuse CLI: ${text}\n`, () => done()));
}

async function output(value: unknown, reply = 'the reply', after = '') {
  const closed = () => new OutputClosed(`Standard output closed before ${reply} was delivered.${after}`);
  if (standardOutput.closed) throw closed();
  if (standardOutput.error) throw standardOutput.error;
  await new Promise<void>((done, fail) => process.stdout.write(
    (typeof value === 'string' ? value : JSON.stringify(value)) + '\n',
    error => error ? fail(readerGone(error) ? closed() : error) : done()));
}

async function stream(session: Pick<CliSession, 'execute'>) {
  let failed = false;
  let line = '';
  const respond = async () => {
    if (!line.trim()) return;
    // A reply that cannot be delivered must not follow an edit: once stdout has failed, run no further request.
    if (standardOutput.closed) throw new OutputClosed('Standard output closed before the next request. No later request ran.');
    if (standardOutput.error) throw standardOutput.error;
    let request: Request | undefined;
    let result: Reply;
    try {
      request = requestSchema.parse(parseJson(line));
      result = await session.execute(request);
    } catch (error) { result = failure(error); }
    failed ||= !result.ok;
    const reply = request?.id === undefined ? 'the reply to a request without an id' : `the reply to request ${JSON.stringify(request.id)}`;
    await output({ id: request?.id, ...result }, reply, ' No later request ran.');
  };
  // Interrupted input must never execute a partial final edit.
  let interrupted = false;
  const input = standardInput();
  function stopReading() { interrupted = true; input.push(null); }
  process.once('SIGINT', stopReading);
  process.once('SIGTERM', stopReading);
  try {
    input.setEncoding('utf8');
    for await (const chunk of input) {
      const parts = String(chunk).split('\n');
      for (const [index, part] of parts.entries()) {
        if (interrupted) return 130;
        if (index) { await respond(); line = ''; }
        line += part;
        if (Buffer.byteLength(line) > MAX_INPUT) throw new Error('Request exceeds 4 MiB.');
      }
    }
    if (interrupted) return 130;
    await respond();
    return failed ? 1 : 0;
  } finally {
    process.off('SIGINT', stopReading);
    process.off('SIGTERM', stopReading);
  }
}

export async function runCli(argv: string[], options: CliOptions): Promise<number> {
  watchStandardOutput();
  try {
    if (argv.length === 1 && argv[0] === '--version') { await output(options.version); return 0; }
    const { launch, request } = await parseCli(argv);
    const ownerOutput = (folder?: string) => {
      const effective = folder === 'project-default' ? launch.projectRoot && defaultOutput(launch.projectRoot) : folder;
      if (launch.outputFolder && launch.live && launch.outputFolder !== effective) {
        throw new Error('Live authority belongs to the running app. Its output folder does not match.');
      }
      return effective;
    };
    if (launch.where) {
      if (launch.policy && launch.outputFolder) {
        const authority = new AuthorityManager();
        const installed = await authority.install(await readAuthorityPolicyFile(launch.policy));
        if (!installed.installed) throw new Error(installed.reason);
        await authority.setPolicyExportFolder(launch.profile, launch.outputFolder);
      }
      const outputFolder = launch.live ? ownerOutput((await liveState(launch.profile)).outputFolder) : launch.outputFolder;
      await output({ version: options.version, executable: options.sourceEntry ?? process.execPath,
        build: options.sourceEntry ? 'development-source' : 'desktop', transport: 'cli',
        scope: launch.scope, outputFolder: outputFolder ?? null, projectRoot: launch.projectRoot, profile: launch.profile, workspace: launch.workspace,
        mode: launch.live ? 'live' : 'standalone' });
      return 0;
    }
    if (request.command === 'help' && !Object.keys(request.args).length) { await output(CLI_HELP); return 0; }
    if (launch.live) {
      if (request.command === 'session') empty.parse(request.args);
      const client = await connectLiveCli(launch.profile);
      try {
        ownerOutput(client.outputFolder);
        if (request.command === 'session') return await stream(client);
        const reply = await client.execute(request);
        await output(reply);
        return reply.ok ? 0 : 1;
      } finally { client.close(); }
    }
    const profile = launch.workspace;
    const runtime = new StudioRuntime({
      userDataPath: profile, outputFolder: launch.outputFolder, mode: 'headless', appVersion: options.version, createDefault: false, authorityPolicyPath: launch.policy,
      nativeAudioBinary: launch.audio ? join(options.nativeDirectory, nativeExecutableName('aimuse-audio')) : undefined,
      pluginScannerBinary: join(options.nativeDirectory, nativeExecutableName('aimuse-plugin-scanner')),
      playbackRenderWorker: options.playbackRenderWorker,
    });
    const session = new CliSession(runtime, launch);
    if (['commands','schema','help','aimuse_help'].includes(request.command)) {
      const reply = await session.execute(request);
      await output(reply);
      return reply.ok ? 0 : 1;
    }
    if (request.command === 'session') empty.parse(request.args);
    await mkdir(profile, { recursive: true, mode: 0o700 });
    const lock = join(profile, 'session.lock');
    const lease = await open(lock, 'wx', 0o600).catch(error => {
      if (error.code === 'EEXIST') throw new Error('CLI workspace already in use. Check the owner of ' + lock + ' before removing any stale lock.');
      throw error;
    });
    try {
      await lease.writeFile(String(process.pid));
      await session.start();
      if (request.command === 'session') return await stream(session);
      const reply = await session.execute(request);
      await output(reply);
      return reply.ok ? 0 : 1;
    } finally {
      try { await session.stop(); }
      finally { await lease.close(); await unlink(lock); }
    }
  } catch (error) {
    // The cleanup above has run. A lost reply is reported once on stderr, never retried on the broken pipe.
    if (error instanceof OutputClosed) { await note(error.message); return CLOSED_OUTPUT_EXIT; }
    // Any other failure stays visible: in the reply when stdout still works, otherwise on stderr.
    const reply = failure(error);
    try { await output(reply); } catch { await note(JSON.stringify(reply)); }
    return 1;
  }
}
