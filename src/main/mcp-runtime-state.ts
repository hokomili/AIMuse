import { chmod, realpath, unlink } from 'node:fs/promises';
import { isAbsolute, relative } from 'node:path';
import process from 'node:process';
import { asRecord, openRuntimeRoot, processIsAlive, readRuntimeFile, runtimeFileLocation,
  type RuntimeFileLocation as McpRuntimeStateLocation, type PreparedRuntimeFileLocation as PreparedMcpRuntimeStateLocation,
  type RuntimePrivacyDependencies as McpRuntimePrivacyDependencies } from './private-runtime-files';
export { assertPrivateWindowsAcl } from './private-runtime-files';
export type { McpRuntimeStateLocation, PreparedMcpRuntimeStateLocation, McpRuntimePrivacyDependencies };
import { atomicWriteFile, syncDirectory } from './persistence';
import { isEphemeralMcpToken } from './mcp-ephemeral-authority';

const INSTANCE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PROFILE_ID = /^[0-9a-f]{64}$/iu;

export interface McpRuntimeState {
  version: 1;
  transport: 'streamable-http';
  authorityLifetime: 'engine';
  pid: number;
  instanceId: string;
  profileId: string;
  url: string;
  token: string;
  startedAt: string;
}

function within(root: string, path: string): boolean {
  const value = relative(root, path);
  return value === '' || (!value.startsWith('..') && !isAbsolute(value));
}

export function mcpRuntimeStateLocation(userDataPath: string): McpRuntimeStateLocation {
  return runtimeFileLocation(userDataPath, 'mcp-runtime');
}

export async function prepareMcpRuntimeStateRoot(userDataPath: string, dependencies: McpRuntimePrivacyDependencies = {}): Promise<PreparedMcpRuntimeStateLocation> {
  return openRuntimeRoot(userDataPath, 'mcp-runtime', true, dependencies);
}

function normalizeLocalMcpUrl(value: unknown): string {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new Error('MCP runtime state URL is invalid.'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.pathname !== '/mcp' || url.username || url.password || url.search || url.hash) throw new Error('MCP runtime state URL must be an exact IPv4 loopback MCP endpoint.');
  return url.toString();
}

export function normalizeMcpRuntimeState(value: unknown, expectedProfileId?: string): McpRuntimeState {
  const state = asRecord(value, 'MCP runtime state');
  const expectedKeys = ['authorityLifetime', 'instanceId', 'pid', 'profileId', 'startedAt', 'token', 'transport', 'url', 'version'];
  if (JSON.stringify(Object.keys(state).sort()) !== JSON.stringify(expectedKeys)) throw new Error('MCP runtime state contains an unexpected field set.');
  if (state.version !== 1 || state.transport !== 'streamable-http' || state.authorityLifetime !== 'engine') throw new Error('MCP runtime state version or lifetime is invalid.');
  const pid = Number(state.pid);
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('MCP runtime state PID is invalid.');
  const instanceId = String(state.instanceId).toLowerCase();
  if (!INSTANCE_ID.test(instanceId)) throw new Error('MCP runtime state instance ID is invalid.');
  const profileId = String(state.profileId).toUpperCase();
  if (!PROFILE_ID.test(profileId) || (expectedProfileId && profileId !== expectedProfileId.toUpperCase())) throw new Error('MCP runtime state profile identity is invalid.');
  const token = String(state.token);
  if (!isEphemeralMcpToken(token)) throw new Error('MCP runtime state authority is invalid.');
  const startedAt = String(state.startedAt);
  if (!Number.isFinite(Date.parse(startedAt))) throw new Error('MCP runtime state start time is invalid.');
  return { version: 1, transport: 'streamable-http', authorityLifetime: 'engine', pid, instanceId, profileId, url: normalizeLocalMcpUrl(state.url), token, startedAt };
}

async function readStateFile(location: PreparedMcpRuntimeStateLocation, expectedProfileId: string | undefined, dependencies: McpRuntimePrivacyDependencies): Promise<McpRuntimeState | undefined> {
  const value = await readRuntimeFile(location, dependencies);
  return value === undefined ? undefined : normalizeMcpRuntimeState(value, expectedProfileId);
}

export async function readMcpRuntimeState(userDataPath: string, expectedProfileId?: string, dependencies: McpRuntimePrivacyDependencies = {}): Promise<McpRuntimeState | undefined> {
  const location = await prepareMcpRuntimeStateRoot(userDataPath, dependencies);
  return readStateFile(location, expectedProfileId, dependencies);
}

/** Reads from a root already prepared and privacy-verified by this process. */
export async function readPreparedMcpRuntimeState(location: PreparedMcpRuntimeStateLocation, expectedProfileId?: string, dependencies: McpRuntimePrivacyDependencies = {}): Promise<McpRuntimeState | undefined> {
  return readStateFile(location, expectedProfileId, dependencies);
}

export async function publishMcpRuntimeState(userDataPath: string, stateValue: McpRuntimeState, dependencies: McpRuntimePrivacyDependencies = {}): Promise<McpRuntimeState> {
  const state = normalizeMcpRuntimeState(stateValue, stateValue.profileId);
  if (state.pid !== process.pid) throw new Error('MCP runtime state must be bound to the publishing engine PID.');
  const location = await prepareMcpRuntimeStateRoot(userDataPath, dependencies);
  const existing = await readStateFile(location, state.profileId, dependencies);
  if (existing && !sameMcpRuntimeAuthority(existing, state)) {
    const processAlive = dependencies.processAlive ?? processIsAlive;
    if (processAlive(existing.pid)) {
      if (await mcpRuntimeStateHealthMatches(existing, dependencies)) throw new Error('Another live AIMuse engine already owns this profile MCP boundary.');
      throw new Error('The existing MCP runtime owner PID is still live but its engine identity is ambiguous; refusing to replace its authority.');
    }
  }
  const serialized = `${JSON.stringify(state)}\n`;
  await atomicWriteFile(location.path, serialized, (bytes) => { normalizeMcpRuntimeState(JSON.parse(bytes.toString('utf8')), state.profileId); });
  if ((dependencies.platform ?? process.platform) !== 'win32') await chmod(location.path, 0o600);
  const persisted = await readStateFile(location, state.profileId, dependencies);
  if (!persisted || !sameMcpRuntimeAuthority(persisted, state)) throw new Error('MCP runtime state did not persist atomically.');
  return persisted;
}

async function mcpRuntimeStateHealthMatches(state: McpRuntimeState, dependencies: McpRuntimePrivacyDependencies): Promise<boolean> {
  const url = new URL(state.url); url.pathname = '/health';
  try {
    const response = await (dependencies.fetchImplementation ?? globalThis.fetch)(url, {
      headers: { authorization: `Bearer ${state.token}`, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(1_500),
    });
    if (!response.ok) return false;
    const body = await response.json() as Record<string, unknown>;
    return body.status === 'ok' && body.pid === state.pid && String(body.instanceId).toLowerCase() === state.instanceId && String(body.profileId).toUpperCase() === state.profileId;
  } catch { return false; }
}

export function sameMcpRuntimeAuthority(left: McpRuntimeState, right: McpRuntimeState): boolean {
  return left.pid === right.pid && left.instanceId === right.instanceId && left.profileId === right.profileId && left.url === right.url && left.token === right.token && left.startedAt === right.startedAt;
}

export async function clearMcpRuntimeState(userDataPath: string, expected: McpRuntimeState, dependencies: McpRuntimePrivacyDependencies = {}): Promise<boolean> {
  const location = await prepareMcpRuntimeStateRoot(userDataPath, dependencies);
  const current = await readStateFile(location, expected.profileId, dependencies);
  if (!current || !sameMcpRuntimeAuthority(current, expected)) return false;
  const canonicalRoot = await realpath(location.root);
  const canonicalFile = await realpath(location.path);
  if (!within(canonicalRoot, canonicalFile)) throw new Error('MCP runtime state escaped its private root.');
  const beforeUnlink = await readStateFile(location, expected.profileId, dependencies);
  if (!beforeUnlink || !sameMcpRuntimeAuthority(beforeUnlink, expected)) return false;
  await unlink(location.path);
  if ((dependencies.platform ?? process.platform) !== 'win32') await syncDirectory(location.root);
  return true;
}
