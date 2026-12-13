import { execFileSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

// Repository-local setting that moves the single Mac development slot, for
// example onto an external drive. Worktrees share it through the common Git
// configuration: git config aimuse.macDevelopmentSlot "/Volumes/<drive>/AIMuse/development"
export const MAC_DEVELOPMENT_SLOT_GIT_KEY = 'aimuse.macDevelopmentSlot';

export function readGitConfigValue(workspace, key) {
  try {
    const value = execFileSync('git', ['config', '--get', key], { cwd: workspace, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
    return value || undefined;
  } catch {
    // Unset key, no repository or no Git: fall back to the default slot.
    return undefined;
  }
}

function within(parent, child) {
  const value = relative(parent, child);
  return value === '' || (value !== '..' && !value.startsWith(`..${sep}`) && !isAbsolute(value));
}

export function macDevelopmentOutput(home = homedir(), { workspace = process.cwd(), readGitConfig = readGitConfigValue } = {}) {
  const configured = readGitConfig(resolve(workspace), MAC_DEVELOPMENT_SLOT_GIT_KEY);
  if (configured === undefined) return resolve(home, 'Library', 'Caches', 'AIMuse', 'development');
  if (!isAbsolute(configured)) throw new Error(`git config ${MAC_DEVELOPMENT_SLOT_GIT_KEY} must be an absolute directory.`);
  const slot = resolve(configured);
  if (within(resolve(workspace), slot)) throw new Error(`git config ${MAC_DEVELOPMENT_SLOT_GIT_KEY} must point outside the source checkout.`);
  return slot;
}

function strictChild(parent, child) {
  const value = relative(parent, child);
  return value !== '' && value !== '..' && !value.startsWith(`..${sep}`) && !isAbsolute(value);
}

// One user-wide slot, including builds launched from other worktrees. Formal
// subjects keep their existing isolated evidence paths and identity contract.
export function packageOutput({ workspace = process.cwd(), platform = process.platform, environment = process.env, home = homedir(), readGitConfig = readGitConfigValue } = {}) {
  const root = resolve(workspace);
  if (platform !== 'darwin') return resolve(root, environment.AIMUSE_FORGE_OUT_DIR || 'out');
  const development = macDevelopmentOutput(home, { workspace: root, readGitConfig });
  if (environment.AIMUSE_FORMAL_RUN_ROOT) {
    const formal = resolve(root, environment.AIMUSE_FORMAL_RUN_ROOT);
    const output = resolve(root, environment.AIMUSE_FORGE_OUT_DIR || join(formal, 'package-output'));
    if (!strictChild(resolve(root, 'test-results', 'luna-high'), formal) || !strictChild(formal, output)) {
      throw new Error('Formal Mac packaging requires a run-scoped test-results/luna-high root and an output strictly inside it.');
    }
    return output;
  }
  if (environment.AIMUSE_FORGE_OUT_DIR && resolve(root, environment.AIMUSE_FORGE_OUT_DIR) !== development) {
    throw new Error(`Mac development packaging uses one shared slot: ${development}. Do not target a locked consumer app or create dated development copies.`);
  }
  return development;
}

export function assertMacDevelopmentTarget({ output, architecture = process.arch, hostArchitecture = process.arch, home = homedir(), workspace = process.cwd(), readGitConfig = readGitConfigValue } = {}) {
  const expected = macDevelopmentOutput(home, { workspace, readGitConfig });
  if (resolve(output) !== expected) throw new Error(`Mac development output must be ${expected}.`);
  if (architecture !== hostArchitecture) throw new Error('The Mac development slot holds only the host architecture. Cross-architecture packages belong to an authorized pre-RC run.');
  for (const other of ['arm64', 'x64', 'universal'].filter((value) => value !== architecture)) {
    try {
      lstatSync(join(expected, `AIMuse-darwin-${other}`));
      throw new Error(`Retire the previous ${other} development package before changing the slot architecture.`);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  // Do not let an aliased cache directory redirect Forge's overwrite into a
  // retained app or user data. Inspect named ancestors, never their contents.
  for (let path = join(expected, `AIMuse-darwin-${architecture}`); ; path = dirname(path)) {
    try {
      const info = lstatSync(path);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Mac development output ancestor must be a real directory: ${path}`);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    if (dirname(path) === path) break;
  }
}

export function assertMacMakeAllowed(environment = process.env) {
  if (!environment.AIMUSE_FORMAL_RUN_ROOT) throw new Error('Mac development keeps one unpacked app only. Use npm run package; installers/archives belong to an authorized pre-RC run.');
}
