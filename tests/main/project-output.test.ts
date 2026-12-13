import { mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { AuthorityManager } from '../../src/main/authority-manager';
import { parseCli } from '../../src/main/cli-arguments';
import { defaultOutput, projectOutput, projectProfile } from '../../src/main/project-output';
import { scopedExport } from '../../src/main/scoped-export';

let home: string;
beforeEach(async () => { home = await realpath(await mkdtemp(join(tmpdir(), 'aimuse-output-'))); });
afterEach(async () => { await rm(home, { recursive: true, force: true }); });

it('honors a bound project preference and keeps source and other projects separate', async () => {
  const root = join(home, 'game');
  const profile = projectProfile(root, home);
  await mkdir(root);
  await mkdir(profile, { recursive: true });
  const config = join(profile, 'output-folder.json');
  const preference = (projectRoot: string, outputFolder: string) => writeFile(config, JSON.stringify({ projectRoot, outputFolder }));
  await preference(root, 'audio/music');
  const folder = await projectOutput(profile, root, home);
  expect(folder).toBe(join(root, 'audio', 'music'));
  const authority = new AuthorityManager();
  authority.setExportFolder(profile, folder);
  expect(await authority.exportRoot(join(folder!, 'nested', 'take.wav'))).toBe(folder);
  expect(await authority.exportRoot(join(folder! + '-other', 'take.wav'))).toBeUndefined();
  expect((await authority.file(join(folder!, 'song.aimuse'), 'write', true)).allowed).toBe(false);
  expect((await authority.file(join(folder!, 'song.aimuse'), 'read', true)).allowed).toBe(false);
  await preference(home, 'audio');
  await expect(projectOutput(profile, root, home)).rejects.toThrow('Wrong output profile');
  await preference(root, '../other');
  await expect(projectOutput(profile, root, home)).rejects.toThrow('traversal');
  await expect(parseCli(['--project', root, '--trust-output-folder', root, '--where'])).rejects.toThrow('dedicated');
  expect((await parseCli(['--project', root, '--trust-output-folder', join(root, 'cues'), '--where'])).launch.outputFolder).toBe(join(root, 'cues'));
  expect((await parseCli(['--personal', '--standalone', '--where'])).launch.outputFolder).toBeUndefined();
});

it('publishes complete batches and rejects redirected companions and parent swaps before writing', async () => {
  const folder = defaultOutput(home);
  const destination = join(folder, 'batch');
  const authority = new AuthorityManager();
  authority.setExportFolder(home, folder);
  const render = (hook?: () => Promise<void>) => scopedExport(authority, folder,
    { projectId: 'project', destination, kind: 'sfx-batch', overwrite: true },
    async staged => {
      await mkdir(staged.destination);
      await writeFile(join(staged.destination, 'hit.wav'), 'new');
      await writeFile(join(staged.destination, 'sfx-export.json'), 'manifest');
      await hook?.();
      return { destination: staged.destination };
    }, () => false);
  await render();
  await writeFile(join(destination, 'hit.wav'), 'old');
  await render();
  expect(await readFile(join(destination, 'hit.wav'), 'utf8')).toBe('new');
  expect(await readFile(join(destination, 'sfx-export.json'), 'utf8')).toBe('manifest');
  const outside = join(home, 'other');
  await mkdir(outside);
  const redirect = (path: string) => symlink(outside, path, process.platform === 'win32' ? 'junction' : 'dir');
  await rm(join(destination, 'sfx-export.json'));
  await redirect(join(destination, 'sfx-export.json'));
  await writeFile(join(destination, 'hit.wav'), 'untouched');
  await expect(render()).rejects.toThrow('linked');
  expect(await readFile(join(destination, 'hit.wav'), 'utf8')).toBe('untouched');
  await expect(render(async () => {
    await rename(destination, join(folder, 'preserved'));
    await redirect(destination);
  })).rejects.toThrow('Redirected');
  await expect(readFile(join(outside, 'hit.wav'))).rejects.toMatchObject({ code: 'ENOENT' });
});
