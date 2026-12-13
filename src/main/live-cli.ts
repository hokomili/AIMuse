import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { chmod, unlink } from 'node:fs/promises';
import { createConnection, createServer, type Socket } from 'node:net';
import { resolve } from 'node:path';
import { z } from 'zod';
import { MAX_INPUT, type Request } from './cli-arguments';
import type { Reply } from './cli';
import { atomicWriteFile } from './persistence';
import { openRuntimeRoot, processIsAlive, readRuntimeFile, type PreparedRuntimeFileLocation } from './private-runtime-files';
import { checkOutputSyntax } from './project-output';
import { profileIdForPath } from './profile-identity';

const stateSchema = z.object({
  outputFolder: z.string().min(1).optional(),
  version: z.literal(1), instance: z.string().uuid(), pid: z.number().int().positive(),
  profile: z.string().regex(/^[A-F0-9]{64}$/), key: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
type State = z.infer<typeof stateSchema>;
interface Peer {
  receive(line: string): Promise<Reply>;
  disconnect(): void;
}

async function readState(location: PreparedRuntimeFileLocation, profile: string) {
  const raw = await readRuntimeFile(location);
  if (raw === undefined) return;
  const checked = stateSchema.safeParse(raw);
  if (!checked.success || checked.data.profile !== profile) throw new Error('Invalid AIMuse live profile identity.');
  return checked.data;
}

// Short even with a very long user data path. Only the instance UUID goes
// into the OS endpoint name. The private credential never crosses the pipe.
function endpoint(instance: string) {
  const name = 'aimuse-cli-' + instance;
  return process.platform === 'win32' ? '\\\\.\\pipe\\' + name : '/tmp/' + name + '.sock';
}

const nonce = () => randomBytes(32).toString('hex');
function proof(state: State, role: 'app' | 'client', challenge: string, response: string) {
  return createHmac('sha256', Buffer.from(state.key, 'hex')).update(
    JSON.stringify([state.version, state.instance, state.pid, state.profile, role, challenge, response])).digest('hex');
}

function confirm(value: string, expected: string) {
  if (!/^[a-f0-9]{64}$/.test(value) || !timingSafeEqual(Buffer.from(value), Buffer.from(expected))) {
    throw new Error('AIMuse live authentication failed.');
  }
}

// Enforce the inbound byte limit before decoding or buffering an entire line.
async function* messages(socket: Socket, limit: number) {
  let parts: Buffer[] = [];
  let length = 0;
  for await (const chunk of socket) {
    const bytes: Buffer = chunk;
    let start = 0;
    while (start < bytes.length) {
      const end = bytes.indexOf(10, start);
      const part = bytes.subarray(start, end < 0 ? bytes.length : end);
      length += part.length;
      if (length > limit) throw new Error('AIMuse live message too large.');
      parts.push(part);
      if (end < 0) break;
      yield Buffer.concat(parts, length).toString('utf8');
      length = 0;
      parts = [];
      start = end + 1;
    }
  }
}

class Channel {
  readonly lines;
  constructor(readonly socket: Socket, limit: number) {
    this.lines = messages(socket, limit);
    socket.on('error', () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
  }
  async read() {
    const line = await this.lines.next();
    if (line.done) throw new Error('AIMuse live connection closed.');
    return line.value;
  }
  async write(value: string) {
    if (this.socket.destroyed) throw new Error('AIMuse live connection lost.');
    await new Promise<void>((done, fail) => this.socket.write(value + '\n', error => error ? fail(error) : done()));
  }
}

async function serve(socket: Socket, state: State, create: () => Peer) {
  const pipe = new Channel(socket, MAX_INPUT);
  const challenge = nonce();
  await pipe.write(challenge);
  const reply = await pipe.read();
  if (!/^[a-f0-9]{128}$/.test(reply)) return;
  const response = reply.slice(0, 64);
  confirm(reply.slice(64), proof(state, 'client', challenge, response));
  socket.setTimeout(0);
  const peer = create();
  socket.once('close', () => peer.disconnect());
  await pipe.write(proof(state, 'app', challenge, response));
  for await (const line of pipe.lines) {
    if (socket.destroyed) break;
    const result = await peer.receive(line);
    await pipe.write(JSON.stringify(result));
  }
}

export async function startLiveCli(userData: string, create: () => Peer, outputFolder?: string) {
  const location = await openRuntimeRoot(userData, 'cli-runtime', true);
  const profile = profileIdForPath(userData);
  const previous = await readState(location, profile);
  if (previous && processIsAlive(previous.pid)) throw new Error('Another running app owns this live CLI profile.');
  const state: State = { version: 1, profile, outputFolder, instance: randomUUID(), key: nonce(), pid: process.pid };
  const sockets = new Set<Socket>();
  const tasks = new Set<Promise<void>>();
  const server = createServer(socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    const task = serve(socket, state, create).catch(() => socket.destroy()).then(() => {
      socket.destroy();
      tasks.delete(task);
    });
    tasks.add(task);
  });
  server.maxConnections = 32;
  const path = endpoint(state.instance);
  const close = async () => {
    const closed = new Promise<void>(done => server.close(() => done()));
    for (const socket of sockets) socket.destroy();
    await Promise.all([closed, ...tasks]);
    const current = await readState(location, profile);
    if (current?.instance === state.instance && current.key === state.key) await unlink(location.path);
  };
  try {
    server.listen(path);
    await once(server, 'listening');
    if (process.platform !== 'win32') await chmod(path, 0o600);
    await atomicWriteFile(location.path, JSON.stringify(state));
    if (process.platform !== 'win32') await chmod(location.path, 0o600);
    if ((await readState(location, profile))?.key !== state.key) throw new Error('Live profile publication failed.');
    return { close };
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}

// Paths supplied by the user are relative to the shell, never to Electron.
function resolvePaths(request: Request) {
  const args = { ...request.args };
  for (const field of ['path', 'destination']) {
    const value = args[field];
    if (typeof value === 'string' && value.length) {
      if (field === 'destination' && /^export(?:_manage| |$)/.test(request.command)) checkOutputSyntax(value);
      args[field] = resolve(value);
    }
  }
  for (const field of ['paths', 'roots']) {
    const value = args[field];
    if (Array.isArray(value)) args[field] = value.map(v => typeof v === 'string' && v.length ? resolve(v) : v);
  }
  return { ...request, args };
}

export async function liveState(userData: string) {
  const unavailable = 'No running AIMuse app with live CLI support at ' + userData + '. Check --profile and start an updated app.';
  let state: State | undefined;
  try {
    state = await readState(await openRuntimeRoot(userData, 'cli-runtime', false), profileIdForPath(userData));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(unavailable);
    throw error;
  }
  if (!state || !processIsAlive(state.pid)) throw new Error(unavailable);
  return state;
}

export async function connectLiveCli(userData: string) {
  const state = await liveState(userData);
  const unavailable = 'Invalid AIMuse challenge.';
  const socket = createConnection(endpoint(state.instance));
  const pipe = new Channel(socket, 128 * 1024 * 1024);
  try {
    const challenge = await pipe.read();
    if (!/^[0-9a-f]{64}$/.test(challenge)) throw new Error(unavailable);
    const response = nonce();
    await pipe.write(response + proof(state, 'client', challenge, response));
    confirm(await pipe.read(), proof(state, 'app', challenge, response));
    socket.setTimeout(0);
  } catch {
    socket.destroy();
    throw new Error('Could not authenticate the running AIMuse app. Check the selected profile.');
  }
  return {
    outputFolder: state.outputFolder,
    close() { socket.destroy(); },
    async execute(request: Request): Promise<Reply> {
      const message = JSON.stringify(resolvePaths(request));
      if (Buffer.byteLength(message) > MAX_INPUT) throw new Error('Request exceeds 4 MiB.');
      if (socket.destroyed) throw new Error('AIMuse disconnected. Start a new session.');
      try {
        await pipe.write(message);
        return JSON.parse(await pipe.read()) as Reply;
      } catch {
        socket.destroy();
        throw new Error('Lost contact with AIMuse. The command may have run. Inspect the project before retrying.');
      }
    },
  };
}
