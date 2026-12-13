import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readlink, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { previewMidiGroove } from '@aimuse/core';
import { makeMidiClip, makeNote } from '../../src/renderer/editor-helpers';
import { EngineRuntime } from '../../src/main/engine-runtime';
import * as persistence from '../../src/main/persistence';
import type { GrooveTemplateLibraryDocument, GrooveTemplateRequest, GrooveTemplateResponse, GrooveTemplateSettings } from '../../src/common/groove-templates';
type Store = InstanceType<typeof import('../../src/main/groove-template-library').GrooveTemplateLibrary>;
type Good = Extract<GrooveTemplateResponse, { ok: true }>;
const common = Object.values(import.meta.glob('../../src/common/groove-templates.ts', { eager: true }))[0] as typeof import('../../src/common/groove-templates') | undefined;
const service = Object.values(import.meta.glob('../../src/main/groove-template-library.ts', { eager: true }))[0] as typeof import('../../src/main/groove-template-library') | undefined;
const originalWrite = persistence.atomicWriteFile, max = Number.MAX_SAFE_INTEGER;
const settings = (): GrooveTemplateSettings => ({ gridTicks: 240, grooveOffsetsTicks: [0, 40], strength: 1 });
const filename = 'groove-templates.json';

describe('profile-owned reusable Groove settings library', () => {
  const evidence = process.env.AIMUSE_GROOVE_TEMPLATE_EVIDENCE_DIR;
  const labels: { index: number; title: string; root: string }[] = [];
  let serial = 0, seedSerial: number, root: string, profileA: string, profileB: string, paths: string[], observations: unknown[];
  let writes: MockInstance<typeof persistence.atomicWriteFile>, nativeStarts: ReturnType<typeof vi.spyOn>[];
  beforeEach(async () => {
    root = evidence ? join(evidence, 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-groove-library-'));
    await mkdir(root, { recursive: true }); profileA = join(root, 'profileA'); profileB = join(root, 'profileB');
    paths = [join(root, 'retained-input.bin'), join(profileA, filename), join(profileB, filename), join(root, 'other-input.json')]; observations = []; seedSerial = 0; nativeStarts = [];
    await writeFile(paths[0], Uint8Array.from([0, 2, 17, 255])); writes = vi.spyOn(persistence, 'atomicWriteFile');
  });
  afterEach(async () => {
    try {
      for (const spy of nativeStarts) expect(spy).not.toHaveBeenCalled();
      const states: unknown[] = [], subjects: { path: string; bytes: number; sha256: string }[] = [];
      for (const path of paths) {
        let info;
        try { info = await lstat(path); } catch (cause) { if ((cause as NodeJS.ErrnoException).code === 'ENOENT') { states.push({ path, exists: false }); continue; } throw cause; }
        if (info.isSymbolicLink()) { states.push({ path, kind: 'symbolic-link', target: await readlink(path) }); continue; }
        if (!info.isFile()) { states.push({ path, kind: 'directory-or-nonfile' }); continue; }
        const b = await readFile(path), m = { path, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }; states.push(m); subjects.push(m);
      }
      const dataPath = join(root, 'input-and-result.json'), effectsPath = join(root, 'effects.json');
      await writeFile(dataPath, JSON.stringify({ observations, states }, null, 2) + '\n');
      await writeFile(effectsPath, JSON.stringify({ noNativeStart: true, writes: writes.mock.calls.map(([path, data]) => { const b = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data); return { path, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex'), utf8: b.toString('utf8') }; }) }, null, 2) + '\n');
      for (const path of [dataPath, effectsPath]) { const b = await readFile(path); subjects.push({ path, bytes: b.length, sha256: createHash('sha256').update(b).digest('hex') }); }
      await writeFile(join(root, 'subjects.json'), JSON.stringify({ title: expect.getState().currentTestName, noNativeStart: true, subjects }, null, 2) + '\n');
      if (evidence) { labels.push({ index: labels.length, title: expect.getState().currentTestName!, root }); await writeFile(join(evidence, 'case-index.json'), JSON.stringify({ cases: labels }, null, 2) + '\n'); }
    } finally { vi.restoreAllMocks(); }
  });
  function make(profile = profileA): Store { expect(typeof service?.GrooveTemplateLibrary).toBe('function'); return new service!.GrooveTemplateLibrary(profile); }
  function good(value: GrooveTemplateResponse): Good { expect(value.ok).toBe(true); if (!value.ok) throw new Error(value.message); return value; }
  async function send(store: Store, request: unknown) {
    const literal = structuredClone(request), result = await store.manage(request); observations.push({ request: literal, result: structuredClone(result) }); return result;
  }
  async function read(store: Store) { return good(await send(store, { action: 'read' })); }
  async function save(store: Store, name = 'Authored pattern', value = settings()) {
    const before = await read(store); return good(await send(store, { action: 'save-as', expectedCapture: before.capture, name, settings: value }));
  }
  function document(): GrooveTemplateLibraryDocument { expect(typeof common?.emptyGrooveTemplateLibrary).toBe('function'); return common!.emptyGrooveTemplateLibrary(); }
  function entry(id = 'library-entry', name = 'Seed pattern', revision = 0) { return { id, name, revision, settings: settings() }; }
  async function seed(value: GrooveTemplateLibraryDocument | Buffer, profile = profileA) {
    const bytes = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value, null, 2) + '\n');
    const retained = join(root, 'seed-input-' + seedSerial++ + '.bin'); paths.push(retained); await writeFile(retained, bytes, { flag: 'wx' }); await mkdir(profile, { recursive: true }); await writeFile(join(profile, filename), bytes); observations.push({ seed: { profile, retained, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } }); return bytes;
  }
  function target(before: Good, id = before.library.entries[0].id) { const selected = before.library.entries.find(value => value.id === id)!; return { expectedCapture: before.capture, id, expectedRevision: selected.revision }; }

  it('[666 baseline] exposes strict settings-only profile library validation without musical scope or authority', () => {
    expect(typeof common?.validateGrooveTemplateLibrary).toBe('function'); const library = document(); library.entries = [entry()]; expect(common!.validateGrooveTemplateLibrary(library)).toEqual(library);
  });
  it('[666 baseline] provides a lazy main-process library whose absent read creates no store', async () => {
    const store = make(), before = await read(store); expect(before.library.entries).toEqual([]); expect(before.library.revision).toBe(0); expect(before.changed).toBe(false); expect(writes).not.toHaveBeenCalled(); await expect(lstat(join(profileA, filename))).rejects.toMatchObject({ code: 'ENOENT' });
  });
  it('persists all literal settings and stable library identity across restart without sharing data with another profile', async () => {
    const store = make(), first = await save(store), selected = first.library.entries[0];
    expect(selected).toMatchObject({ name: 'Authored pattern', revision: 0, settings: settings() }); expect(selected.id).toBeTruthy(); expect(first.library.revision).toBe(1);
    expect((await read(make())).library).toEqual(first.library); expect((await read(make(profileB))).library.entries).toEqual([]); expect((await read(make(profileB))).capture).not.toBe(first.capture);
    const raw = await readFile(join(profileA, filename), 'utf8'); expect(JSON.parse(raw)).toEqual(first.library); for (const forbidden of ['projectId', 'clipId', 'noteIds', 'scope', 'comparison', 'authority', 'token']) expect(raw).not.toContain(forbidden);
  });
  it('never overwrites an existing name through Save as and replaces only an explicitly captured entry', async () => {
    const store = make(), first = await save(store), bytes = await readFile(join(profileA, filename));
    const duplicate = await send(store, { action: 'save-as', expectedCapture: first.capture, name: first.library.entries[0].name, settings: { ...settings(), strength: 0.5 } }); expect(duplicate).toMatchObject({ ok: false, code: 'conflict' }); expect(await readFile(join(profileA, filename))).toEqual(bytes);
    const next = good(await send(store, { action: 'replace', ...target(first), settings: { gridTicks: 120, grooveOffsetsTicks: [-1, 3, 0], strength: 0.25 } }));
    expect(next.library.entries[0].id).toBe(first.library.entries[0].id); expect(next.library.entries[0].name).toBe(first.library.entries[0].name); expect(next.library.entries[0].revision).toBe(1); expect(next.library.entries[0].settings).toEqual({ gridTicks: 120, grooveOffsetsTicks: [-1, 3, 0], strength: 0.25 }); expect(next.library.revision).toBe(2);
  });
  it('renames and deletes only an explicit identity while preserving surviving order and values', async () => {
    const store = make(); await save(store, 'First'); const two = await save(store, 'Second'), second = two.library.entries[1];
    const renamed = good(await send(store, { action: 'rename', ...target(two), name: 'Renamed first' })); expect(renamed.library.entries.map(value => value.name)).toEqual(['Renamed first', 'Second']); expect(renamed.library.entries[1]).toEqual(second);
    const removed = good(await send(store, { action: 'delete', ...target(renamed) })); expect(removed.library.entries).toEqual([second]); expect(removed.library.revision).toBe(4);
  });
  it('refuses a rename collision without merging two templates', async () => {
    const store = make(); await save(store, 'First'); const two = await save(store, 'Second'), bytes = await readFile(join(profileA, filename));
    expect(await send(store, { action: 'rename', ...target(two), name: 'Second' })).toMatchObject({ ok: false, code: 'conflict' }); expect(await readFile(join(profileA, filename))).toEqual(bytes);
  });
  it('keeps unchanged explicit Replace and Rename free of writes and revision increments', async () => {
    const store = make(), first = await save(store), bytes = await readFile(join(profileA, filename)), count = writes.mock.calls.length;
    for (const request of [{ action: 'replace', ...target(first), settings: settings() }, { action: 'rename', ...target(first), name: first.library.entries[0].name }]) {
      const result = good(await send(store, request)); expect(result.changed).toBe(false); expect(result.library).toEqual(first.library); expect(result.capture).toBe(first.capture);
    }
    expect(writes.mock.calls).toHaveLength(count); expect(await readFile(join(profileA, filename))).toEqual(bytes);
  });
  it.each(['capture', 'revision', 'missing target'] as const)('refuses a stale %s without overwriting or substituting another identity', async fault => {
    const store = make(), first = await save(store), bytes = await readFile(join(profileA, filename)), expected = target(first);
    if (fault === 'capture') expected.expectedCapture = '0'.repeat(64); else if (fault === 'revision') expected.expectedRevision++; else expected.id = 'missing-entry';
    expect(await send(store, { action: 'replace', ...expected, settings: { ...settings(), strength: 0.5 } })).toMatchObject({ ok: false, code: 'conflict' }); expect(await readFile(join(profileA, filename))).toEqual(bytes);
  });
  it('guards same-revision file content changes through the complete raw-byte capture', async () => {
    const store = make(), first = await save(store), raw = await readFile(join(profileA, filename)); await seed(Buffer.concat([raw, Buffer.from('\n')]));
    expect(await send(store, { action: 'rename', ...target(first), name: 'Unreviewed replacement' })).toMatchObject({ ok: false, code: 'conflict' });
    const current = await read(store); expect(current.library).toEqual(first.library); expect(current.capture).not.toBe(first.capture); expect(await readFile(join(profileA, filename))).toEqual(Buffer.concat([raw, Buffer.from('\n')]));
  });
  it('serializes simultaneous mutations so only one old capture can commit and later deliberate refresh can proceed', async () => {
    const store = make(), initial = await read(store);
    const results = await Promise.all([send(store, { action: 'save-as', expectedCapture: initial.capture, name: 'First', settings: settings() }), send(store, { action: 'save-as', expectedCapture: initial.capture, name: 'Second', settings: settings() })]);
    expect(results[0].ok).toBe(true); expect(results[1]).toMatchObject({ ok: false, code: 'conflict' }); expect((await read(store)).library.entries.map(value => value.name)).toEqual(['First']); expect((await save(store, 'Second')).library.entries.map(value => value.name)).toEqual(['First', 'Second']);
  });
  it('captures caller settings before a queued request can be mutated and returns detached library values', async () => {
    const store = make(), initial = await read(store), request: GrooveTemplateRequest = { action: 'save-as', expectedCapture: initial.capture, name: 'Original name', settings: settings() };
    const pending = send(store, request); request.name = 'Changed caller'; request.settings.gridTicks = 999; request.settings.grooveOffsetsTicks[1] = -999;
    const result = good(await pending); expect(result.library.entries[0]).toMatchObject({ name: 'Original name', settings: settings() }); result.library.entries[0].settings.grooveOffsetsTicks[1] = 999;
    expect((await read(store)).library.entries[0].settings).toEqual(settings());
  });
  it('retains loaded literal timing independently of later replacement and deletion', async () => {
    const store = make(), first = await save(store), loaded = first.library.entries[0].settings, literal = { scope: 'all' as const, ...loaded }, before = structuredClone(literal);
    const clip = makeMidiClip('independent-track', 0), note = makeNote(250, 60, 30); clip.notes[note.id] = note; clip.noteOrder.push(note.id); const preview = previewMidiGroove(clip, literal);
    const replaced = good(await send(store, { action: 'replace', ...target(first), settings: { gridTicks: 120, grooveOffsetsTicks: [17, 0], strength: 0.5 } })); await send(store, { action: 'delete', ...target(replaced) });
    expect(literal).toEqual(before); expect(previewMidiGroove(clip, literal)).toEqual(preview); expect((await read(store)).library.entries).toEqual([]); expect(Object.keys(literal).sort()).toEqual(['gridTicks', 'grooveOffsetsTicks', 'scope', 'strength']);
  });
  it.each([
    { gridTicks: 0 }, { gridTicks: 0.5 }, { gridTicks: max }, { grooveOffsetsTicks: [0] }, { grooveOffsetsTicks: Array(65).fill(0) },
    { grooveOffsetsTicks: [0, max + 1] }, { strength: -0.1 }, { strength: Infinity }, { scope: 'selected' }, { noteIds: ['PRIVATE NOTE'] }, { authority: 'PRIVATE AUTHORITY' },
  ])('rejects a complete invalid or scoped settings payload %j before any storage write', async changes => {
    const store = make(), initial = await read(store), response = await send(store, { action: 'save-as', expectedCapture: initial.capture, name: 'Invalid', settings: { ...settings(), ...changes } }); expect(response).toMatchObject({ ok: false, code: 'invalid' }); expect(writes).not.toHaveBeenCalled(); await expect(lstat(join(profileA, filename))).rejects.toMatchObject({ code: 'ENOENT' }); expect(JSON.stringify(response)).not.toContain('PRIVATE');
  });
  it('uses the canonical 64-step safe cycle and complete signed offsets without presets or musical IDs', async () => {
    const store = make(), value = { gridTicks: Math.floor(max / 64), grooveOffsetsTicks: Array.from({ length: 64 }, (_, index) => index % 2 ? max : -max), strength: 0.125 }, result = await save(store, 'Complete 64-step pattern', value);
    expect(result.library.entries[0].settings).toEqual(value); expect(common!.GrooveTemplateSettingsSchema.safeParse(value).success).toBe(true); expect(result.library.entries[0].settings.grooveOffsetsTicks).toHaveLength(64);
  });
  it.each(['', ' ', ' outer', 'outer ', 'x'.repeat(201)])('refuses unsupported template name %j without creating a file', async name => {
    const store = make(), initial = await read(store); expect(await send(store, { action: 'save-as', expectedCapture: initial.capture, name, settings: settings() })).toMatchObject({ ok: false, code: 'invalid' }); expect(writes).not.toHaveBeenCalled();
  });
  it('treats a full label as text while writing only the fixed profile file', async () => {
    const other = join(root, 'other-input.json'), retained = Buffer.from('RETAIN THIS INPUT'); await writeFile(other, retained);
    const label = '../other-input.json <img src=x> &🙂' + 'L'.repeat(150), result = await save(make(), label); expect(result.library.entries[0].name).toBe(label); expect(await readFile(other)).toEqual(retained); expect(writes.mock.calls.map(call => call[0])).toEqual([join(profileA, filename)]);
  });
  it('admits exactly 128 complete entries and refuses one more without dropping or rewriting existing templates', async () => {
    const value = document(); value.entries = Array.from({ length: 127 }, (_, index) => entry('entry-' + index, 'Pattern ' + index)); value.revision = 127; await seed(value);
    const store = make(), full = await save(store, 'Last complete entry'); expect(full.library.entries).toHaveLength(128); expect(full.library.entries.slice(0, 127)).toEqual(value.entries); const bytes = await readFile(join(profileA, filename));
    expect(await send(store, { action: 'save-as', expectedCapture: full.capture, name: 'One too many', settings: settings() })).toMatchObject({ ok: false, code: 'capacity' }); expect(await readFile(join(profileA, filename))).toEqual(bytes);
  });
  it('accepts the inclusive one-MiB file bound and refuses a larger stored file without reset', async () => {
    const raw = Buffer.from(JSON.stringify(document())), exact = Buffer.concat([raw, Buffer.alloc(1_048_576 - raw.length, 0x20)]); await seed(exact); const store = make(); expect((await read(store)).library.entries).toEqual([]);
    const larger = Buffer.concat([exact, Buffer.from(' ')]); await seed(larger); expect(await send(store, { action: 'read' })).toMatchObject({ ok: false, code: 'unavailable' }); expect(await readFile(join(profileA, filename))).toEqual(larger); expect(writes).not.toHaveBeenCalled();
  });
  it.each(['invalid JSON', 'future version', 'wrong format', 'foreign field', 'duplicate name', 'duplicate ID', 'unsafe revision', 'incomplete settings'] as const)('preserves %s stored bytes on both read and attempted mutation', async fault => {
    const store = make(), initial = await read(store), value = document(); value.entries = [entry()]; let bytes: Buffer;
    if (fault === 'invalid JSON') bytes = Buffer.from('PRIVATE INVALID JSON');
    else { const raw = value as unknown as Record<string, unknown>; if (fault === 'future version') raw.version = 2; else if (fault === 'wrong format') raw.format = 'other'; else if (fault === 'foreign field') raw.projectId = 'PRIVATE PROJECT'; else if (fault === 'duplicate name') value.entries.push(entry('second-ID')); else if (fault === 'duplicate ID') value.entries.push(entry('library-entry', 'Different name')); else if (fault === 'unsafe revision') raw.revision = max + 1; else (value.entries[0].settings as unknown as Record<string, unknown>).strength = undefined; bytes = Buffer.from(JSON.stringify(value)); }
    await seed(bytes); for (const request of [{ action: 'read' }, { action: 'save-as', expectedCapture: initial.capture, name: 'Do not reset', settings: settings() }]) { const response = await send(store, request); expect(response).toMatchObject({ ok: false, code: 'unavailable' }); expect(JSON.stringify(response)).not.toContain('PRIVATE'); }
    expect(await readFile(join(profileA, filename))).toEqual(bytes); expect(writes).not.toHaveBeenCalled();
  });
  it('preserves invalid UTF-8 rather than decoding replacement characters into an accepted library', async () => {
    const raw = Buffer.from(JSON.stringify({ ...document(), entries: [entry()] })), bytes = Buffer.concat([raw.subarray(0, raw.length - 1), Buffer.from([0xff]), raw.subarray(raw.length - 1)]); await seed(bytes);
    expect(await send(make(), { action: 'read' })).toMatchObject({ ok: false, code: 'unavailable' }); expect(await readFile(join(profileA, filename))).toEqual(bytes); expect(writes).not.toHaveBeenCalled();
  });
  it.skipIf(process.platform === 'win32')('refuses a symbolic-link store without reading or replacing its target', async () => {
    const other = join(root, 'other-input.json'), bytes = Buffer.from(JSON.stringify(document())); await writeFile(other, bytes); await mkdir(profileA, { recursive: true }); await symlink(other, join(profileA, filename));
    const store = make(); expect(await send(store, { action: 'read' })).toMatchObject({ ok: false, code: 'unavailable' }); expect(await send(store, { action: 'save-as', expectedCapture: '0'.repeat(64), name: 'No replacement', settings: settings() })).toMatchObject({ ok: false, code: 'unavailable' }); expect((await lstat(join(profileA, filename))).isSymbolicLink()).toBe(true); expect(await readFile(other)).toEqual(bytes); expect(writes).not.toHaveBeenCalled();
  });
  it('refuses a directory store without removing or resetting it', async () => {
    await mkdir(join(profileA, filename), { recursive: true }); expect(await send(make(), { action: 'read' })).toMatchObject({ ok: false, code: 'unavailable' }); expect((await lstat(join(profileA, filename))).isDirectory()).toBe(true); expect(writes).not.toHaveBeenCalled();
  });
  it.each(['write', 'staging verification'] as const)('keeps original bytes after a real atomic %s failure and permits deliberate retry', async fault => {
    const store = make(), first = await save(store), bytes = await readFile(join(profileA, filename));
    writes.mockImplementationOnce((path, data, validate) => originalWrite(path, data, validate, { write: async file => { if (fault === 'write') throw new Error('PRIVATE WRITE FAILURE'); await file.writeFile('different staging bytes'); } }));
    const request = { action: 'replace', ...target(first), settings: { ...settings(), strength: 0.5 } }; const response = await send(store, request); expect(response).toMatchObject({ ok: false, code: 'unavailable' }); expect(JSON.stringify(response)).not.toContain('PRIVATE'); expect(await readFile(join(profileA, filename))).toEqual(bytes); expect((await read(store)).capture).toBe(first.capture); expect(good(await send(store, request)).library.entries[0].settings.strength).toBe(0.5);
  });
  it('reports an actual replacement followed by directory-sync failure as committed with a reload warning instead of retrying or claiming old bytes', async () => {
    const store = make(), first = await save(store);
    writes.mockImplementationOnce((path, data, validate) => originalWrite(path, data, validate, { syncDirectory: async () => { throw new Error('PRIVATE DIRECTORY SYNC FAILURE'); } }));
    const request = { action: 'replace', ...target(first), settings: { ...settings(), strength: 0.25 } }, result = good(await send(store, request)); expect(result.changed).toBe(true); expect(result.warning).toMatch(/Reload/); expect(result.library.entries[0].settings.strength).toBe(0.25); expect(JSON.parse(await readFile(join(profileA, filename), 'utf8'))).toEqual(result.library);
    const count = writes.mock.calls.length; expect(await send(store, request)).toMatchObject({ ok: false, code: 'conflict' }); expect(writes.mock.calls).toHaveLength(count); expect((await read(store)).library).toEqual(result.library);
  });
  it('admits the final safe library increment and retains read-only/no-op access at MAX', async () => {
    const value = document(); value.revision = max - 1; await seed(value); const store = make(), final = await save(store); expect(final.library.revision).toBe(max);
    const bytes = await readFile(join(profileA, filename)); expect(good(await send(store, { action: 'replace', ...target(final), settings: settings() })).changed).toBe(false);
    expect(await send(store, { action: 'rename', ...target(final), name: 'Cannot advance' })).toMatchObject({ ok: false, code: 'capacity' }); expect((await read(store)).library.revision).toBe(max); expect(await readFile(join(profileA, filename))).toEqual(bytes);
  });
  it('admits a final-safe entry increment but refuses a further change without corrupting either counter', async () => {
    const value = document(); value.entries = [entry('last-entry', 'Final safe', max - 1)]; await seed(value); const store = make(), first = await read(store);
    const final = good(await send(store, { action: 'replace', ...target(first), settings: { ...settings(), strength: 0.5 } })); expect(final.library.entries[0].revision).toBe(max); expect(final.library.revision).toBe(1); const bytes = await readFile(join(profileA, filename));
    expect(await send(store, { action: 'replace', ...target(final), settings: settings() })).toMatchObject({ ok: false, code: 'capacity' }); expect(await readFile(join(profileA, filename))).toEqual(bytes);
  });
  it('allows no-op read and deletion of MAX read-only entry metadata when the library can still advance', async () => {
    const value = document(); value.entries = [entry('readonly-entry', 'Read-only MAX', max)]; await seed(value); const store = make(), before = await read(store);
    expect(good(await send(store, { action: 'replace', ...target(before), settings: settings() })).changed).toBe(false); const result = good(await send(store, { action: 'delete', ...target(before) })); expect(result.library.entries).toEqual([]); expect(result.library.revision).toBe(1);
  });
  it('wires one lazy library to the actual effective runtime profile without starting audio/MCP or changing workspace history', async () => {
    const runtime = new EngineRuntime({ userDataPath: profileB, profileId: 'B'.repeat(64), appVersion: 'isolated-library-fixture', mode: 'headless' });
    nativeStarts.push(vi.spyOn(runtime.audio, 'start'), vi.spyOn(runtime.mcp, 'start')); const before = runtime.projects.snapshot(); expect(writes).not.toHaveBeenCalled();
    expect((await read(runtime.grooveTemplates)).library.entries).toEqual([]); const saved = await save(runtime.grooveTemplates, 'Runtime profile only'); expect(saved.library.entries).toHaveLength(1);
    await expect(lstat(join(profileA, filename))).rejects.toMatchObject({ code: 'ENOENT' }); expect(JSON.parse(await readFile(join(profileB, filename), 'utf8'))).toEqual(saved.library); expect(runtime.projects.snapshot()).toEqual(before);
  });
});
