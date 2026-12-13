import { lstat, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { profileIdForPath } from './profile-identity';

export type Target = { scope: 'project' | 'profile'; path: string } | { scope: 'personal' };
export type CliMode = 'live' | 'standalone';
export interface CliProfile {
  scope: Target['scope'];
  projectRoot?: string;
  profile: string;
  workspace: string;
  live: boolean;
}

async function entry(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function inferTarget(cwd: string, home: string): Promise<Target> {
  if (cwd === home) return { scope: 'personal' };
  for (let dir = cwd; dir !== home && dirname(dir) !== dir; dir = dirname(dir)) {
    if (await entry(join(dir, '.git')) || await entry(join(dir, 'AGENTS.md'))) return { scope: 'project', path: dir };
  }
  return { scope: 'project', path: cwd };
}

function personalApp(home: string) {
  const base = process.platform === 'darwin' ? join(home, 'Library', 'Application Support')
    : process.platform === 'win32' ? process.env.APPDATA : process.env.XDG_CONFIG_HOME || join(home, '.config');
  if (!base) throw new Error('Specify the app user data directory with --profile DIR.');
  return join(base, 'AIMuse');
}

async function checkDirectory(path: string) {
  const info = await entry(path);
  if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error('Refusing a redirected CLI directory: ' + path);
}

// Resolution never starts a studio or writes to a profile. A present but invalid
// discovery file must go through live authentication and fail closed.
export async function cliProfile(target?: Target, mode?: CliMode, cwd = process.cwd(), home = homedir()): Promise<CliProfile> {
  // Preserve the original "aimuse --live" shortcut for the user's editor.
  target ??= mode === 'live' ? { scope: 'personal' } : await inferTarget(cwd, home);
  const store = join(home, '.aimuse');
  let profile: string;
  let projectRoot: string | undefined;
  if (target.scope === 'project') {
    projectRoot = await realpath(resolve(cwd, target.path));
    if (!(await stat(projectRoot)).isDirectory()) throw new Error('--project needs an existing directory.');
    const parent = join(store, 'project-profiles');
    profile = join(parent, profileIdForPath(projectRoot).slice(0, 24).toLowerCase());
    for (const dir of [store, parent, profile]) await checkDirectory(dir);
  } else {
    profile = target.scope === 'personal' ? personalApp(home) : resolve(cwd, target.path);
  }
  const discovery = join(profile, 'cli-runtime');
  if (!mode) await checkDirectory(discovery);
  const live = mode === 'live' || (!mode && Boolean(await entry(join(discovery, 'engine.json'))));
  // Keep the original standalone personal journal separate from the desktop.
  const workspace = live ? profile : join(target.scope === 'personal' ? store : profile, 'aimuse-cli');
  if (!live) await checkDirectory(workspace);
  return { scope: target.scope, projectRoot, profile, workspace, live };
}
