import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, realpath, rename, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, parse, relative, sep } from 'node:path';
import type { ExportRequest } from '../common/contracts';
import type { AuthorityManager } from './authority-manager';
import { checkOutputSyntax, contains, pathEntry } from './project-output';

// Do not follow links, including dangling links and Windows junctions. Walk
// existing ancestors before creating any new ones. Repeat after rendering.
async function directory(path: string, create: boolean) {
  checkOutputSyntax(path);
  let current = parse(path).root;
  for (const name of path.slice(current.length).split(sep).filter(Boolean)) {
    current = join(current, name);
    if (/\.aimuse(pack)?$/i.test(name)) throw new Error('Cannot export into a native project.');
    let info = await pathEntry(current);
    if (!info) {
      if (!create) continue;
      await mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
      info = await pathEntry(current);
    }
    if (!info?.isDirectory() || info.isSymbolicLink() || relative(current, await realpath(current))) {
      throw new Error('Redirected or invalid output directory.');
    }
    if (await pathEntry(join(current, 'project.json')) && await pathEntry(join(current, 'manifest.json'))) {
      throw new Error('Cannot export into a native project.');
    }
  }
}

async function checkFile(path: string, overwrite: boolean) {
  checkOutputSyntax(path);
  const info = await pathEntry(path);
  if (!info) return;
  if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1 || relative(path, await realpath(path))) {
    throw new Error('Refusing a linked or non-file export destination.');
  }
  if (!overwrite) throw new Error('Export destination exists and overwrite was not explicitly requested.');
}

// A renderer must never receive an agent-controlled destination under this
// grant. Keep the render private, then validate the actual set of artifacts
// (including track-derived names and companion manifests) before publication.
export async function scopedExport<T extends { destination: string }>(
  authority: AuthorityManager, root: string, request: ExportRequest,
  render: (staged: ExportRequest) => Promise<T>, cancelled: () => boolean,
): Promise<T> {
  const target = request.destination;
  const batch = request.kind === 'stems' || request.kind === 'sfx-batch';
  const folder = batch ? target : dirname(target);
  if (!contains(root, folder) || request.kind === 'pack') throw new Error('Destination requires separate authority.');
  const overwrite = request.overwrite === true;
  const validate = async (create: boolean) => {
    if (cancelled()) throw new Error('Export cancelled.');
    if (await authority.exportRoot(target) !== root) throw new Error('Output folder permission has changed.');
    await directory(folder, create);
  };
  await validate(false);
  if (!batch) await checkFile(target, overwrite);
  const staging = await mkdtemp(join(tmpdir(), 'aimuse-export-'));
  try {
    const destination = join(staging, batch ? 'files' : basename(target));
    const result = await render({ ...request, destination });
    const names = batch ? await readdir(destination) : [basename(target)];
    const artifacts = names.map(name => {
      if (batch && !name.endsWith('.wav') && !(request.kind === 'sfx-batch' && name === 'sfx-export.json')) {
        throw new Error('Unrecognized batch export artifact.');
      }
      return { source: batch ? join(destination, name) : destination, output: join(folder, name) };
    });
    await validate(true);
    for (const { output } of artifacts) await checkFile(output, overwrite);
    for (const { source, output } of artifacts) {
      await validate(false);
      await checkFile(output, overwrite);
      if (!overwrite) {
        await copyFile(source, output, constants.COPYFILE_EXCL);
        continue;
      }
      // Rename a new sibling instead of truncating a possibly linked file.
      const pending = join(folder, '.aimuse-' + randomUUID() + '.tmp');
      await copyFile(source, pending, constants.COPYFILE_EXCL);
      try {
        await validate(false);
        await checkFile(output, true);
        await rename(pending, output);
      } catch (error) {
        await directory(folder, false);
        await unlink(pending);
        throw error;
      }
    }
    return { ...result, destination: target };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
