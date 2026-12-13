import { spawn } from 'node:child_process';
import { constants as filesystemConstants, type Stats } from 'node:fs';
import { chmod, lstat, mkdir, open, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import process from 'node:process';

const WINDOWS_SYSTEM_SID = 'S-1-5-18';
const WINDOWS_ADMINISTRATORS_SID = 'S-1-5-32-544';
const MAX_STATE_BYTES = 16 * 1024;

export interface RuntimeFileLocation {
  root: string;
  path: string;
}

export interface PreparedRuntimeFileLocation extends RuntimeFileLocation {
  canonicalRoot: string;
  device: string;
  inode: string;
  platform: NodeJS.Platform;
}

export interface RuntimePrivacyDependencies {
  platform?: NodeJS.Platform;
  currentUid?: number;
  protectWindowsRoot?: (root: string) => Promise<void>;
  inspectWindowsPath?: (path: string) => Promise<unknown>;
  currentWindowsSid?: () => Promise<string>;
  fetchImplementation?: typeof globalThis.fetch;
  processAlive?: (pid: number) => boolean;
}

interface WindowsAclRule {
  sid: string;
  type: string;
  inherited: boolean;
  rights: string;
}

interface WindowsAcl {
  protected: boolean;
  ownerSid: string;
  rules: WindowsAclRule | WindowsAclRule[];
}

export function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function commandError(command: string, code: number, stdout: string, stderr: string): Error {
  const detail = [stderr, stdout].map((value) => value.trim()).filter(Boolean).join('\n');
  return new Error(`${command} exited with ${code}${detail ? `: ${detail}` : '.'}`);
}

async function runCommand(command: string, arguments_: string[], environment: NodeJS.ProcessEnv = process.env): Promise<string> {
  return new Promise((resolveOutput, reject) => {
    const child = spawn(command, arguments_, { env: environment, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.on('data', (chunk: string) => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolveOutput(stdout) : reject(commandError(command, code ?? 1, stdout, stderr)));
  });
}

function windowsPowerShell(): string {
  return `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
}

async function currentWindowsSid(): Promise<string> {
  const output = await runCommand('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
  const sid = output.match(/S-\d-(?:\d+-)+\d+/iu)?.[0]?.toUpperCase();
  if (!sid) throw new Error('Unable to identify the current Windows user SID.');
  return sid;
}

async function inspectWindowsPath(path: string): Promise<WindowsAcl> {
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$acl = Get-Acl -LiteralPath $env:AIMUSE_RUNTIME_PATH',
    '$owner = (New-Object System.Security.Principal.NTAccount($acl.Owner)).Translate([System.Security.Principal.SecurityIdentifier]).Value',
    '$rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]) | ForEach-Object { [pscustomobject]@{ sid = $_.IdentityReference.Value; type = $_.AccessControlType.ToString(); inherited = $_.IsInherited; rights = $_.FileSystemRights.ToString() } })',
    '[pscustomobject]@{ protected = $acl.AreAccessRulesProtected; ownerSid = $owner; rules = $rules } | ConvertTo-Json -Compress -Depth 5',
  ].join('; ');
  // Windows PowerShell must not load incompatible modules inherited from PowerShell 7.
  const environment: NodeJS.ProcessEnv = { ...process.env, AIMUSE_RUNTIME_PATH: path };
  for (const key of Object.keys(environment)) if (key.toLowerCase() === 'psmodulepath') delete environment[key];
  const output = await runCommand(windowsPowerShell(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], environment);
  return asRecord(JSON.parse(output), `ACL for ${path}`) as unknown as WindowsAcl;
}

export function assertPrivateWindowsAcl(value: unknown, currentSid: string, requireProtected: boolean): void {
  const acl = asRecord(value, 'Windows ACL');
  const normalizedCurrent = currentSid.toUpperCase();
  const allowed = new Set([normalizedCurrent, WINDOWS_SYSTEM_SID, WINDOWS_ADMINISTRATORS_SID]);
  if (String(acl.ownerSid).toUpperCase() !== normalizedCurrent) throw new Error('AIMuse runtime path is not owned by the launching Windows user.');
  if (requireProtected && acl.protected !== true) throw new Error('AIMuse runtime root still inherits access rules.');
  const rules = Array.isArray(acl.rules) ? acl.rules : acl.rules ? [acl.rules] : [];
  if (!rules.length) throw new Error('AIMuse runtime path has no access rule for the launching Windows user.');
  let currentUserHasFullControl = false;
  for (const valueRule of rules) {
    const rule = asRecord(valueRule, 'Windows ACL rule');
    const sid = String(rule.sid).toUpperCase();
    if (!allowed.has(sid)) throw new Error(`AIMuse runtime path grants an unexpected principal: ${sid}.`);
    if (rule.type !== 'Allow') throw new Error(`AIMuse runtime path contains a non-Allow rule for ${sid}.`);
    if (sid === normalizedCurrent && String(rule.rights).includes('FullControl')) currentUserHasFullControl = true;
  }
  if (!currentUserHasFullControl) throw new Error('AIMuse runtime path does not grant the launching Windows user FullControl.');
}

async function protectWindowsRoot(root: string, sid: string): Promise<void> {
  await runCommand('icacls.exe', [
    root,
    '/inheritance:r',
    '/grant:r',
    `*${sid}:(OI)(CI)(F)`,
    `*${WINDOWS_SYSTEM_SID}:(OI)(CI)(F)`,
    `*${WINDOWS_ADMINISTRATORS_SID}:(OI)(CI)(F)`,
  ]);
}

function samePath(left: string, right: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? left.toUpperCase() === right.toUpperCase() : left === right;
}

export function processIsAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; }
}

function assertPosixPrivate(info: Stats, path: string, currentUid?: number): void {
  if (typeof currentUid === 'number' && info.uid !== currentUid) throw new Error(`AIMuse runtime path is not owned by the launching user: ${path}.`);
  if ((info.mode & 0o077) !== 0) throw new Error(`AIMuse runtime path is group/world accessible: ${path}.`);
}

export function runtimeFileLocation(userDataPath: string, name: 'mcp-runtime' | 'cli-runtime'): RuntimeFileLocation {
  const root = join(resolve(userDataPath), name);
  return { root, path: join(root, 'engine.json') };
}

function filesystemIdentity(info: Stats): { device: string; inode: string } {
  const device = Number(info.dev);
  const inode = Number(info.ino);
  if (!Number.isFinite(device) || device < 0 || !Number.isFinite(inode) || inode < 0) throw new Error('AIMuse runtime root does not expose a stable filesystem identity.');
  return { device: String(info.dev), inode: String(info.ino) };
}

async function assertPreparedRuntimeRoot(location: PreparedRuntimeFileLocation, dependencies: RuntimePrivacyDependencies): Promise<void> {
  const info = await lstat(location.root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('AIMuse runtime root identity changed.');
  const identity = filesystemIdentity(info);
  const canonical = await realpath(location.root);
  if (!samePath(canonical, location.canonicalRoot, location.platform) || identity.device !== location.device || identity.inode !== location.inode) throw new Error('AIMuse runtime root filesystem identity changed.');
  if (location.platform !== 'win32') assertPosixPrivate(info, location.root, dependencies.currentUid ?? (typeof process.getuid === 'function' ? process.getuid() : undefined));
}

// Readers must never create a profile, grant themselves access, or repair its permissions.
export async function openRuntimeRoot(userDataPath: string, name: 'mcp-runtime' | 'cli-runtime', create: boolean,
  dependencies: RuntimePrivacyDependencies = {}): Promise<PreparedRuntimeFileLocation> {
  const location = runtimeFileLocation(userDataPath, name);
  if (create) await mkdir(location.root, { recursive: true, mode: 0o700 });
  const rootInfo = await lstat(location.root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error(`AIMuse runtime root must be a real directory: ${location.root}.`);
  const canonical = await realpath(location.root);
  const platform = dependencies.platform ?? process.platform;
  const canonicalUserData = await realpath(resolve(userDataPath));
  if (!samePath(canonical, join(canonicalUserData, name), platform)) throw new Error(`AIMuse runtime root resolves somewhere unexpected: ${location.root}.`);
  if (platform === 'win32') {
    const getSid = dependencies.currentWindowsSid ?? currentWindowsSid;
    const sid = (await getSid()).toUpperCase();
    if (create) await (dependencies.protectWindowsRoot ?? ((root) => protectWindowsRoot(root, sid)))(location.root);
    const inspect = dependencies.inspectWindowsPath ?? inspectWindowsPath;
    assertPrivateWindowsAcl(await inspect(location.root), sid, true);
  } else {
    if (create) await chmod(location.root, 0o700);
    const protectedRoot = await lstat(location.root);
    assertPosixPrivate(protectedRoot, location.root, dependencies.currentUid ?? (typeof process.getuid === 'function' ? process.getuid() : undefined));
  }
  const protectedInfo = await lstat(location.root);
  return { ...location, canonicalRoot: canonical, ...filesystemIdentity(protectedInfo), platform };
}

export async function readRuntimeFile(location: PreparedRuntimeFileLocation, dependencies: RuntimePrivacyDependencies = {}): Promise<unknown> {
  await assertPreparedRuntimeRoot(location, dependencies);
  let pathInfo: Stats;
  try { pathInfo = await lstat(location.path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  if (!pathInfo.isFile() || pathInfo.isSymbolicLink()) throw new Error('AIMuse runtime state must be a real regular file.');
  const platform = dependencies.platform ?? process.platform;
  if (platform !== 'win32') assertPosixPrivate(pathInfo, location.path, dependencies.currentUid ?? (typeof process.getuid === 'function' ? process.getuid() : undefined));
  if (platform === 'win32' && location.root.endsWith('cli-runtime')) {
    const sid = await (dependencies.currentWindowsSid ?? currentWindowsSid)();
    assertPrivateWindowsAcl(await (dependencies.inspectWindowsPath ?? inspectWindowsPath)(location.path), sid, false);
  }
  const flags = filesystemConstants.O_RDONLY | (platform === 'win32' ? 0 : filesystemConstants.O_NOFOLLOW);
  const handle = await open(location.path, flags);
  try {
    const openedInfo = await handle.stat();
    if (!openedInfo.isFile() || openedInfo.dev !== pathInfo.dev || openedInfo.ino !== pathInfo.ino) throw new Error('AIMuse runtime state changed while it was opened.');
    if (openedInfo.size > MAX_STATE_BYTES) throw new Error('AIMuse runtime state is unexpectedly large.');
    const bytes = await handle.readFile();
    await assertPreparedRuntimeRoot(location, dependencies);
    return JSON.parse(bytes.toString('utf8'));
  } finally { await handle.close(); }
}
