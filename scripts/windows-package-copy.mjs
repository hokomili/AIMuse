import { constants, copyFileSync, lstatSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { join, basename, dirname, isAbsolute } from 'node:path';

// Forge 7.11.2 joins its **/.bin glob with Win32 separators. fast-glob
// consequently starts at cwd, even for an absolute staging path. Limit that
// search to the extracted Electron resources. The dedicated packaging child
// has one target. A failed copy exits that child before making an installer.
export function windowsPackageCopy(host = process) {
  let active;
  return {
    enter(buildPath) {
      if (active) throw new Error('Concurrent Windows package copies are unsupported.');
      const resources = dirname(buildPath);
      if (!isAbsolute(buildPath) || basename(buildPath) !== 'app' || basename(resources) !== 'resources') {
        throw new Error('Expected an absolute Electron resources/app staging path.');
      }
      const previous = host.cwd();
      host.chdir(resources);
      active = { previous, buildPath };
    },
    restore(buildPath) {
      if (!active) throw new Error('Missing Windows package copy context.');
      const current = active;
      host.chdir(current.previous);
      active = undefined;
      if (current.buildPath !== buildPath) throw new Error('Windows package copy target changed.');
    },
  };
}

// Squirrel writes its releasify log beside its executable. Keep that output
// with this run, outside both the pinned dependency tree and make artifacts.
export function windowsInstallerVendor(workspace, output) {
  const source = join(workspace, 'node_modules', 'electron-winstaller', 'vendor');
  if (!lstatSync(source).isDirectory()) throw new Error('Expected the Squirrel vendor directory.');
  const vendor = mkdtempSync(join(output, 'squirrel-tools-'));
  for (const name of readdirSync(source)) {
    const original = join(source, name);
    const copy = join(vendor, name);
    if (!lstatSync(original).isFile()) throw new Error('Expected regular Squirrel vendor files.');
    copyFileSync(original, copy, constants.COPYFILE_EXCL);
    if (!readFileSync(original).equals(readFileSync(copy))) throw new Error('Squirrel vendor copy differs.');
  }
  return vendor;
}
