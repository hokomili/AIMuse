import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { HUMAN_ACTOR, createId, nowIso } from '@aimuse/core';
import { EngineRuntime } from '../../src/main/engine-runtime';
import { profileIdForPath } from '../../src/main/profile-identity';
import { connectLiveCli } from '../../src/main/live-cli';
import type { WorkspaceEvent } from '../../src/common/contracts';
import { cliProfile } from '../../src/main/cli-profile';
import { parseCli } from '../../src/main/cli-arguments';

// The CLI client must never start a listener or load Electron or the MCP SDK.
const guard = `
    import { registerHooks } from 'node:module';
    import { Server } from 'node:net';
    registerHooks({resolve(id, ctx, next) {
      if (id.startsWith('@modelcontextprotocol/') || id === 'electron') throw Error('Unexpected dependency ' + id);
      return next(id, ctx);
    }});
    Server.prototype.listen = () => { throw Error('Unexpected server'); };
  `;

// A reader that leaves before the reply, as `aimuse tools | Select-Object -First 1` did on Windows. Its end of the pipe
// closes before the child starts, so the first reply's write fails on every platform, whatever the reader's timing.
async function withReaderGone(args: string[], requests: object[] = []) {
  const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard),
    'scripts/aimuse.mjs', ...args], { windowsHide: true });
  child.stdout.destroy();
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += String(chunk); });
  if (requests.length) child.stdin.end(requests.map(request => JSON.stringify(request)).join('\n'));
  else child.stdin.end();
  const [code] = await once(child, 'close');
  return { code, stderr };
}

it('distinguishes launch authority from the requested operation and refuses ambiguous inputs', async () => {
  expect((await parseCli(['new', '--help'])).request).toEqual({ command: 'help', args: {} });
  await expect(parseCli(['--project', '.', '--personal', 'stream'])).rejects.toThrow('Choose one');
  await expect(parseCli(['--live', '--standalone', 'stream'])).rejects.toThrow('Choose one');
  await expect(parseCli(['--live', '--trust-folder', '.', 'save'])).rejects.toThrow('authority');
  const result = await parseCli(['export', 'master', 'mix.wav', '--end-tick', '3840', '--trust-folder=.', '--overwrite']);
  expect(result.launch).toMatchObject({ trust: [resolve('.')], overwrite: [], audio: false });
  expect(result.request).toEqual({ command: 'export', args: { kind: 'master', destination: 'mix.wav', endTick: 3840, overwrite: true } });
  await expect(parseCli(['save', 'a', '--json', '{"path":"b"}'])).rejects.toThrow('Duplicate');
  await expect(parseCli(['open', 'a', '--authority-policy', 'p', '--trust-folder', '.'])).rejects.toThrow('policy');
});

it('routes nested project work consistently and keeps discovery read-only and separate from personal work', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'aimuse-target-')));
  const root = join(home, 'First game'), sub = join(root, 'Music');
  try {
    await mkdir(sub, { recursive: true });
    await writeFile(join(root, 'AGENTS.md'), '');
    const project = await cliProfile(undefined, undefined, sub, home);
    expect(project).toEqual(await cliProfile({ scope: 'project', path: root }, undefined, home, home));
    expect(project).toMatchObject({ scope: 'project', projectRoot: root, live: false });
    expect((await cliProfile({ scope: 'project', path: sub }, undefined, home, home)).profile).not.toBe(project.profile);
    expect(await cliProfile(undefined, 'standalone', home, home)).toMatchObject({ scope: 'personal', workspace: join(home, '.aimuse', 'aimuse-cli') });
    expect(await readdir(home)).toEqual(['First game']);
    await mkdir(join(project.profile, 'cli-runtime'), { recursive: true });
    await writeFile(join(project.profile, 'cli-runtime', 'engine.json'), 'stale');
    expect((await cliProfile(undefined, undefined, sub, home)).live).toBe(true);
    expect((await cliProfile(undefined, 'standalone', sub, home)).live).toBe(false);
  } finally { await rm(home, { recursive: true, force: true }); }
});

it('runs a complete agent session without an SDK, Electron, a listener, or implicit write permission', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aimuse-cli-'));
  try {
    const destination = join(root, 'mix.wav');
    const steps = [
      { command: 'tools' },
      { command: 'project new', args: { name: 'Pulse', bpm: 120 } },
      { command: 'apply', args: { clientOperationId: 'beat-1', score: [{ name: 'Keys', beats: 2, notes: [[0, 60, 1, 80]] }] } },
      { command: 'inspect clips' },
      { id: 'render', command: 'export master', args: { destination, endTick: 1920 } },
      { command: 'export master', args: { destination, overwrite: true } },
      { command: 'undo' },
      { command: 'inspect clips' },
      { command: 'report read' },
      { command: 'groove read' },
      { command: 'media import', args: { paths: [join(root, 'missing.mid')] } },
    ];
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard),
      'scripts/aimuse.mjs', '--profile', root, '--trust-folder', root, 'session'], {
      encoding: 'utf8', input: steps.map(s => JSON.stringify(s)).join('\n'), windowsHide: true, timeout: 25000,
    });
    expect(result.status, result.stderr).toBe(1);
    const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
    expect(replies).toHaveLength(steps.length);
    expect(replies[0].data).toHaveLength(12);
    expect(replies[2]).toMatchObject({ ok: true, data: { status: 'committed' } });
    expect(replies[3].data.items[0]).toMatchObject({ name: 'Keys', notes: 1 });
    expect(replies[4]).toMatchObject({ id: 'render', ok: true, data: { status: 'completed' } });
    expect((await readFile(destination)).toString('ascii', 0, 4)).toBe('RIFF');
    expect(replies[5]).toMatchObject({ ok: false, error: 'approval_required' });
    expect(replies[6].data.status).toBe('committed');
    expect(replies[7].data.items).toEqual([]);
    expect(replies[8].data.capture).toBeTruthy();
    expect(replies[9].data.capture).toBeTruthy();
    expect(replies[10]).toMatchObject({ ok: false, data: { imported: [] } });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('stops a one-shot command whose reader has gone with one stderr line, and delivers the whole reply to a reader that stays', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aimuse-cli-'));
  try {
    expect(await withReaderGone(['--profile', root, 'tools']))
      .toEqual({ code: 141, stderr: 'AIMuse CLI: Standard output closed before the reply was delivered.\n' });
    const kept = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard),
      'scripts/aimuse.mjs', '--profile', root, 'tools'], { encoding: 'utf8', windowsHide: true, timeout: 25000 });
    expect(kept.status, kept.stderr).toBe(0);
    expect(kept.stderr).toBe('');
    expect(kept.stdout.split('\n')).toHaveLength(2);
    expect(JSON.parse(kept.stdout).data).toHaveLength(12);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('runs no queued request after a stream reply its reader cannot receive, and releases the workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'aimuse-cli-'));
  try {
    const destination = join(root, 'mix.wav');
    expect(await withReaderGone(['--profile', root, '--trust-folder', root, 'session'], [
      { id: 'new', command: 'project new', args: { name: 'Pulse', bpm: 120 } },
      { command: 'apply', args: { clientOperationId: 'beat-1', score: [{ name: 'Keys', beats: 2, notes: [[0, 60, 1, 80]] }] } },
      { command: 'export master', args: { destination, endTick: 1920 } },
    ])).toEqual({ code: 141,
      stderr: 'AIMuse CLI: Standard output closed before the reply to request "new" was delivered. No later request ran.\n' });
    await expect(readFile(destination)).rejects.toMatchObject({ code: 'ENOENT' });
    const next = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard),
      'scripts/aimuse.mjs', '--profile', root, 'session'], {
      encoding: 'utf8', input: JSON.stringify({ command: 'status' }), windowsHide: true, timeout: 25000,
    });
    expect(next.status, next.stderr).toBe(0);
    expect(JSON.parse(next.stdout)).toMatchObject({ ok: true });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);

it('edits the attached editor’s unsaved project through a separate CLI process with MCP disabled', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'aimuse-live-')));
  const root = join(home, 'Project');
  await mkdir(root);
  vi.stubEnv(process.platform === 'win32' ? 'USERPROFILE' : 'HOME', home);
  const { profile } = await cliProfile({ scope: 'project', path: root });
  const runtime = new EngineRuntime({ userDataPath: profile, profileId: profileIdForPath(profile),
    mode: 'interactive', appVersion: 'test', liveCli: true, disableMcp: true });
  const p = runtime.projects;
  runtime.setUiAttached(true);
  const published: number[] = [];
  p.on('event', (event: WorkspaceEvent) => {
    if (event.type === 'workspace' && event.snapshot.activeProject) published.push(event.snapshot.activeProject.revision);
  });
  try {
    await runtime.start();
    expect(runtime.mcp.connection().url).toBeUndefined();
    expect(p.getMcpInfo()).toMatchObject({ running: false, liveCli: true });
    // Even a client that knows the endpoint cannot enter without this launch's credential.
    const path = join(profile, 'cli-runtime', 'engine.json');
    const record = await readFile(path);
    try {
      await writeFile(path, JSON.stringify({ ...JSON.parse(record.toString('utf8')), key: '00'.repeat(32) }));
      await expect(connectLiveCli(profile)).rejects.toThrow('authenticate');
      expect(p.getMcpInfo().sessions).toHaveLength(0);
    } finally { await writeFile(path, record); }
    const project = p.getActiveProject()!;
    const trackId = project.trackOrder[0];
    const child = spawn(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(guard),
      'scripts/aimuse.mjs', '--project', root, '--live', 'stream'], { windowsHide: true });
    const done = once(child, 'close');
    let errors = '';
    child.stderr.on('data', chunk => { errors += String(chunk); });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    async function call(command: string, args = {}) {
      child.stdin.write(JSON.stringify({ command, args }) + '\n');
      const line = await lines.next();
      if (line.done) throw new Error('Unexpected CLI shutdown ' + errors);
      return JSON.parse(line.value);
    }
    try {
      const status = await call('status');
      expect(status).toMatchObject({ ok: true, data: { live: true, activeProjectId: project.id, engine: { uiAttached: true } } });
      const lock = p.acquireLock({ projectId: project.id, entityIds: [trackId] });
      const pan = (expectedRevision: number) => call('apply', {
        operations: [{ kind: 'track.update', trackId, changes: { pan: 0.25 }, expectedRevision }],
      });
      expect(await pan(0)).toMatchObject({ ok: false, error: 'locked' });
      await p.apply({ id: createId('tx'), clientOperationId: createId('intent'), actor: HUMAN_ACTOR, label: 'User pan',
        projectId: project.id, createdAt: nowIso(), operations: [{ kind: 'track.update', trackId, changes: { pan: -0.25 }, expectedRevision: 0 }] }, HUMAN_ACTOR);
      p.releaseLock(lock.lockId!);
      expect(await pan(0)).toMatchObject({ ok: false, error: 'conflict' });
      expect(await call('inspect tracks')).toMatchObject({ ok: true, data: { projectId: project.id, revision: 1 } });
      expect(await pan(1)).toMatchObject({ ok: true, data: { status: 'committed', revision: 2 } });
      expect(p.getActiveProject()!.tracks[trackId]).toMatchObject({ pan: 0.25, updatedBy: status.data.actorId });
      expect(published).toContain(2);
      expect(await call('undo')).toMatchObject({ ok: true, data: { status: 'committed' } });
      expect(p.getActiveProject()!.tracks[trackId].pan).toBe(-0.25);
      expect(await call('new', { name: 'Alternative' })).toMatchObject({ data: { activeProjectId: project.id, background: true } });
      const folder = join(root, 'output', 'aimuse');
      const destination = join(folder, 'Nested', 'song.mid');
      const midi = (overwrite: boolean) => call('export midi', { destination, overwrite });
      expect(await midi(false)).toMatchObject({ ok: true, data: { status: 'completed' } });
      await writeFile(destination, 'old export');
      expect(await midi(true)).toMatchObject({ ok: true, data: { status: 'completed' } });
      expect((await readFile(destination)).toString('ascii', 0, 4)).toBe('MThd');
      const outside = join(root, 'elsewhere.mid');
      expect(await call('export midi', { destination: outside, trustOutputFolder: root })).toMatchObject({ ok: false });
      const refused = await call('export midi', { destination: outside, overwrite: true });
      expect(refused.error).toBe('approval_required');
      p.resolveJob(refused.data.jobId, 'deny');
      await expect(readFile(outside)).rejects.toMatchObject({ code: 'ENOENT' });
      const approval = await call('save', { path: join(folder, 'requested.aimuse') });
      expect(approval).toMatchObject({ ok: false, error: 'approval_required' });
      expect(p.getJob(approval.data.jobId)?.status).toBe('waiting-for-user');
      p.resolveJob(approval.data.jobId, 'deny');
      expect(await call('close', { force: true })).toMatchObject({ ok: false });
      child.stdin.end();
      expect((await done)[0], errors).toBe(1); // Expected lock, conflict and refused requests.
      await vi.waitFor(() => expect(p.getMcpInfo().sessions).toHaveLength(0));
      expect(p.getActiveProjectId()).toBe(project.id);
      await expect(readFile(join(profile, 'aimuse-cli', 'active-project'))).rejects.toMatchObject({ code: 'ENOENT' });
      // A live edit queued behind a reply the reader cannot receive never reaches the open project.
      const track = structuredClone(p.getActiveProject()!.tracks[trackId]);
      expect(await withReaderGone(['--project', root, '--live', 'stream'], [
        { id: 'status', command: 'status' },
        { command: 'apply', args: { operations: [{ kind: 'track.update', trackId, changes: { pan: 0.5 }, expectedRevision: track.revision }] } },
      ])).toEqual({ code: 141,
        stderr: 'AIMuse CLI: Standard output closed before the reply to request "status" was delivered. No later request ran.\n' });
      expect(p.getActiveProject()!.tracks[trackId]).toEqual(track);
    } finally {
      if (child.exitCode === null) child.kill();
    }
  } finally {
    await runtime.stop();
    vi.unstubAllEnvs();
    await rm(home, { recursive: true, force: true });
  }
  await expect(connectLiveCli(profile)).rejects.toThrow('No running AIMuse');
}, 45000);
