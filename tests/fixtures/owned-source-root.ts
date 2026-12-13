import { lstatSync, mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, posix, resolve, win32 } from 'node:path';

export function isFixtureChild(root: string, path: string, paths = process.platform === 'win32' ? win32 : posix) {
  if (!paths.isAbsolute(root) || !paths.isAbsolute(path)) return false;
  const name = paths.relative(root, path);
  return name !== '' && name !== '..' && !name.startsWith('..' + paths.sep) && !paths.isAbsolute(name);
}

function privateDirectory(path: string) {
  const info = lstatSync(path);
  if (!info.isDirectory() || info.isSymbolicLink() || realpathSync(path) !== path) throw new Error('Source fixtures require a real canonical directory.');
  if (process.platform !== 'win32' && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid?.())) throw new Error('Source fixtures require an owner-private directory.');
}

/** Every test file gets fresh disposable output; formal input/environment declarations stay untouched. */
export function ownedSourceRoot(environment = process.env, workspace = process.cwd()) {
  let base: string;
  if (environment.AIMUSE_FORMAL_RUN_ROOT) {
    const formal = resolve(environment.AIMUSE_FORMAL_RUN_ROOT);
    if (!isFixtureChild(resolve(workspace, 'test-results', 'luna-high'), formal)) throw new Error('Formal source fixtures must stay below the declared run.');
    privateDirectory(formal);
    base = join(formal, 'source-fixtures');
    mkdirSync(base, { recursive: true, mode: 0o700 });
  } else if (environment.AIMUSE_SOURCE_FIXTURE_ROOT) {
    if (!isAbsolute(environment.AIMUSE_SOURCE_FIXTURE_ROOT)) throw new Error('Maintainer fixture root must be absolute.');
    base = resolve(environment.AIMUSE_SOURCE_FIXTURE_ROOT);
  } else base = realpathSync(mkdtempSync(join(tmpdir(), 'aimuse-source-fixtures-')));
  privateDirectory(base);
  return realpathSync(mkdtempSync(join(base, 'suite-')));
}
