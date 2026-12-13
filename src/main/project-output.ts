import { lstat, readFile, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { profileIdForPath } from './profile-identity';

export const defaultOutput = (root: string) => join(root, 'output', 'aimuse');
const profiles = (home: string) => join(home, '.aimuse', 'project-profiles');
export const projectProfile = (root: string, home = homedir()) =>
  join(profiles(home), profileIdForPath(root).slice(0, 24).toLowerCase());
export function contains(root: string, path: string) {
  const tail = relative(root, path);
  return !isAbsolute(tail) && tail !== '..' && !tail.startsWith('..' + sep);
}

export async function pathEntry(path: string) {
  try { return await lstat(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

export function checkOutputSyntax(path: string) {
  if (!path || path.includes('\0') || path.split(/[\\/]/).includes('..')) throw new Error('Invalid export path or traversal.');
  if (process.platform === 'win32' && (/^[\\/]{2}/.test(path) || path.replace(/^[a-z]:[\\/]/i, '').split(/[\\/]/)
    .some(part => part !== '.' && (/:|[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))))) {
    throw new Error('Use a local, unambiguous Windows export path.');
  }
}

export function outputDirectory(path: string, root?: string) {
  checkOutputSyntax(path);
  const folder = resolve(path);
  if (folder === parse(folder).root || (root && contains(folder, root))) {
    throw new Error('Choose a dedicated output folder, not a volume or project root.');
  }
  return folder;
}

// Only a launch or an owner-side preference can designate a different export
// folder. Never parse permission instructions out of a checked-out project.
const preference = z.object({ projectRoot: z.string().min(1), outputFolder: z.string().min(1) }).strict();
export async function projectOutput(profile: string, root?: string, home = homedir()) {
  if (relative(profiles(home), dirname(profile)) || !/^[a-f0-9]{24}$/.test(basename(profile))) return;
  for (const dir of [join(home, '.aimuse'), profiles(home), profile]) {
    const info = await pathEntry(dir);
    if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new Error('Redirected project profile.');
  }
  const path = join(profile, 'output-folder.json');
  const info = await pathEntry(path);
  if (info) {
    if (info.isSymbolicLink() || !info.isFile() || info.size > 65536 || info.nlink !== 1) throw new Error('Invalid output-folder.json.');
    const saved = preference.parse(JSON.parse(await readFile(path, 'utf8')));
    const owner = await realpath(saved.projectRoot);
    if (!isAbsolute(saved.projectRoot) || relative(profile, projectProfile(owner, home))) throw new Error('Wrong output profile.');
    checkOutputSyntax(saved.outputFolder);
    const folder = outputDirectory(resolve(owner, saved.outputFolder), owner);
    if (!contains(owner, folder)) throw new Error('Project output preferences must name a project subfolder.');
    return folder;
  }
  return root ? defaultOutput(root) : 'project-default';
}

// Engines started with the original --user-data-dir know the profile hash
// but have no root path. Match only the fixed suffix and recompute the hash
// from its canonical ancestor. A client cannot nominate a different grant.
export async function ownedOutput(folder: string, profile: string, target: string) {
  if (folder !== 'project-default') return contains(folder, target) ? folder : undefined;
  for (let dir = target; dirname(dir) !== dir; dir = dirname(dir)) {
    const root = dirname(dirname(dir));
    if (relative(defaultOutput(root), dir) || relative(projectProfile(root), profile)) continue;
    if (relative(await realpath(root), root)) throw new Error('Redirected project root.');
    return dir;
  }
}
