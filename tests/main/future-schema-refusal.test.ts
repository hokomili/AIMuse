import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject, entityBase, migrateProject, type AIMuseProject } from '@aimuse/core';
import { readProjectFolder, saveProjectFolder, packProjectFolder, unpackProjectPack, type ProjectPackUnpackEffect } from '../../src/main/persistence';
import { AudioEngineController } from '../../src/main/audio-engine';
import { ProjectService } from '../../src/main/project-service';
import { RecoveryJournal } from '../../src/main/journal';
import { TransactionTraceStore } from '../../src/main/trace-store';

function legacyShape(project: AIMuseProject = createProject('sfx', 'Version refusal'), schemaVersion: unknown = 1) {
  return { ...structuredClone(project), schemaVersion, sfxDeliverables: { legacy_sfx: { ...entityBase('sfx'), id: 'legacy_sfx', name: 'Legacy one shot', startTick: 0, endTick: 960, variantCount: 2, tags: [], seamlessLoop: false, targetLufs: -16, namingTemplate: '{name}_{index}', exportFormat: 'wav' } } };
}
const jsonBytes = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
let root: string | undefined; let audio: AudioEngineController | undefined;
afterEach(async () => { vi.restoreAllMocks(); await audio?.stop(); if (root) await rm(root, { recursive: true, force: true }); root = undefined; audio = undefined; });
async function directory() { root ??= await mkdtemp(join(tmpdir(), 'aimuse-future-schema-refusal-')); return root; }
async function folder(name: string, subject: 'manifest' | 'project') {
  const project = createProject('sfx', name); const saved = await saveProjectFolder(project, join(await directory(), name + '.aimuse'), { appVersion: 'test' });
  const manifestPath = join(saved.projectPath, 'manifest.json'); const projectPath = join(saved.projectPath, 'project.json'); const auditPath = join(saved.projectPath, 'activity', 'file-audit.jsonl');
  const manifest = JSON.parse((await readFile(manifestPath)).toString('utf8')) as Record<string, unknown>; const validManifest = jsonBytes(manifest);
  const legacy = legacyShape(project); const supported = jsonBytes(legacy); const future = jsonBytes({ ...legacyShape(project, 2), futureAudioLayout: { layout: ['future-only-channel'], payload: { exact: 'preserve this unknown data' } } });
  const manifestBytes = subject === 'manifest' ? jsonBytes({ ...manifest, schemaVersion: 2, futureIndex: ['untouched'] }) : validManifest;
  const projectBytes = subject === 'manifest' ? Buffer.from('not JSON: manifest refusal must precede project parsing\n') : future;
  const auditBytes = Buffer.from('not NDJSON: schema refusal must precede audit parsing\n');
  await writeFile(manifestPath, manifestBytes); await writeFile(projectPath, projectBytes); await mkdir(join(saved.projectPath, 'activity'), { recursive: true }); await writeFile(auditPath, auditBytes);
  return { project, path: saved.projectPath, manifestPath, projectPath, auditPath, manifestBytes, projectBytes, auditBytes, validManifest, supported };
}
async function expectPreserved(value: Awaited<ReturnType<typeof folder>>) {
  expect(await readFile(value.manifestPath)).toEqual(value.manifestBytes); expect(await readFile(value.projectPath)).toEqual(value.projectBytes); expect(await readFile(value.auditPath)).toEqual(value.auditBytes);
}

describe('unsupported project schema refusal corpus', () => {
  it.each([
    ['next version', 2], ['distant integer version', 2147483647], ['numeric string', '2'], ['current-version string', '1'], ['fractional version', 1.5], ['missing version', undefined], ['null version', null], ['boolean version', true], ['object version', { major: 2 }],
  ] as const)('refuses %s before legacy backfill or unknown-field stripping, preserving the original input', (_name, version) => {
    const source = { ...legacyShape(), schemaVersion: version, futureAudioLayout: { opaque: ['exact future content', { spelling: 'unchanged' }] } }; const before = structuredClone(source);
    expect(() => migrateProject(source)).toThrow('Unsupported AIMuse schema version: ' + String(version) + '.'); expect(source).toEqual(before); expect(source.sfxDeliverables.legacy_sfx).not.toHaveProperty('variation'); expect(source.sfxDeliverables.legacy_sfx).not.toHaveProperty('tailMilliseconds');
  });
  it('keeps valid schema-1 legacy backfill cloned and leaves the source version and fields unchanged', () => {
    const source = legacyShape(); const before = structuredClone(source); const current = migrateProject(source);
    expect(current.schemaVersion).toBe(1); expect(current.sfxDeliverables.legacy_sfx).toMatchObject({ tailMilliseconds: 0, variation: { seed: 1, pitchRangeSemitones: 0, gainRangeDb: 0, timingRangeMilliseconds: 0 } }); expect(source).toEqual(before); expect(source.sfxDeliverables.legacy_sfx).not.toHaveProperty('variation');
  });
  it.each(['manifest', 'project'] as const)('refuses a future %s before later parsing or repair and preserves working-folder bytes', async subject => {
    const value = await folder('Future ' + subject, subject); const message = subject === 'manifest' ? 'Unsupported AIMuse project manifest.' : 'Unsupported AIMuse schema version: 2.';
    await expect(readProjectFolder(value.path)).rejects.toThrow(message); await expectPreserved(value);
    // Restore only this test's own supported fixture; successful read must not rewrite legacy bytes.
    await writeFile(value.manifestPath, value.validManifest); await writeFile(value.projectPath, value.supported); await writeFile(value.auditPath, '');
    const loaded = await readProjectFolder(value.path); expect(loaded.project.id).toBe(value.project.id); expect(loaded.project.sfxDeliverables.legacy_sfx).toMatchObject({ tailMilliseconds: 0, variation: { seed: 1 } }); expect(loaded.warnings).toEqual([]); expect(await readFile(value.projectPath)).toEqual(value.supported); expect(await readFile(value.manifestPath)).toEqual(value.validManifest);
  });
  it('keeps existing live/transport/durable state on unsupported opens and continues sequentially to a valid project', async () => {
    const first = await folder('Future manifest', 'manifest'); const second = await folder('Future project', 'project'); const validProject = createProject('song', 'Supported later file'); const valid = await saveProjectFolder(validProject, join(root!, 'Supported.aimuse'), { appVersion: 'test' });
    audio = new AudioEngineController(); const journal = new RecoveryJournal(join(root!, 'recovery')); const trace = new TransactionTraceStore(join(root!, 'traces')); const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root!, 'checkpoints'), journal, trace, audio }); await projects.initialize();
    const before = projects.getProjects(); const active = projects.getActiveProjectId(); const transport = audio.snapshot(); const compact = vi.spyOn(journal, 'compact'); const prepare = vi.spyOn(audio, 'prepareProject'); const synchronize = vi.spyOn(audio, 'synchronizeProject'); const append = vi.spyOn(journal, 'appendSnapshot');
    const refused = await projects.open([first.path, second.path]); expect(refused.opened).toEqual([]); expect(refused.warnings).toEqual(['Future manifest.aimuse: Unsupported AIMuse project manifest.', 'Future project.aimuse: Unsupported AIMuse schema version: 2.']); expect(projects.getProjects()).toEqual(before); expect(projects.getActiveProjectId()).toBe(active); expect(audio.snapshot()).toEqual(transport); expect(compact).not.toHaveBeenCalled(); expect(prepare).not.toHaveBeenCalled(); expect(synchronize).not.toHaveBeenCalled(); expect(append).not.toHaveBeenCalled(); await expectPreserved(first); await expectPreserved(second);
    const result = await projects.open([first.path, valid.projectPath, second.path]); expect(result.opened).toEqual([validProject.id]); expect(result.warnings).toEqual(refused.warnings); expect(projects.getActiveProjectId()).toBe(validProject.id); expect(projects.getProject(validProject.id)).toMatchObject({ schemaVersion: 1, name: 'Supported later file' }); expect(projects.getProject(first.project.id)).toBeUndefined(); expect(projects.getProject(second.project.id)).toBeUndefined(); expect(compact).toHaveBeenCalledTimes(1); expect(synchronize).toHaveBeenCalledTimes(1); await expectPreserved(first); await expectPreserved(second);
  });
  it.each(['manifest', 'project'] as const)('refuses a packed future %s, cleans only its newly created extraction and preserves the source archive/folder', async subject => {
    const value = await folder('Packed future ' + subject, subject); const archive = await packProjectFolder(value.path, join(root!, 'future-' + subject + '.aimusepack')); const before = await readFile(archive); const destination = join(root!, 'unpacked-' + subject + '.aimuse'); const effects: ProjectPackUnpackEffect[] = [];
    await expect(unpackProjectPack(archive, destination, { observe: effect => effects.push(effect) })).rejects.toThrow(subject === 'manifest' ? 'Unsupported AIMuse project manifest.' : 'Unsupported AIMuse schema version: 2.');
    expect(await readFile(archive)).toEqual(before); await expectPreserved(value); await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' }); expect(effects).toContainEqual({ phase: 'project-validation', state: 'started' }); expect(effects).not.toContainEqual({ phase: 'project-validation', state: 'completed' }); expect(effects.filter(effect => effect.phase === 'destination')).toEqual([{ phase: 'destination', state: 'root-created' }, { phase: 'destination', state: 'cleanup-started' }, { phase: 'destination', state: 'removed' }]);
  });
});
