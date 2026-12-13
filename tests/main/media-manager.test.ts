import { bundledSoundFontPath } from '../../src/main/soundfont-bank';
import { BUNDLED_SOUNDFONT } from '../../src/common/soundfont-library';
import { packProjectFolder, readProjectFolder, saveProjectFolder, unpackProjectPack } from '../../src/main/persistence';
import { entityBase, HUMAN_ACTOR, createId, createTrack, nowIso, ticksToSamples, ticksToSeconds } from '@aimuse/core';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Midi } from '@tonejs/midi';
import { parseMidi, writeMidi, type MidiData } from 'midi-file';
import { encodeMidi } from '../../src/main/midi-export';
import { MAX_MIDI_IMPORT_EVENTS } from '../../src/main/midi-import';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { MediaManager } from '../../src/main/media-manager';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';

describe('MediaManager MIDI import', () => {
  let root: string;
  let audio: AudioEngineController;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'aimuse-media-'));
    audio = new AudioEngineController();
    await audio.start();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await audio.stop();
    await rm(root, { recursive: true, force: true });
  });

  it('imports a large admitted controller stream without overflowing the argument stack', async () => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const projectId = projects.getActiveProjectId()!;
    const count = MAX_MIDI_IMPORT_EVENTS - 1; // Include the final end-of-track in the source budget.
    const events: MidiData['tracks'][number] = Array.from({ length: count }, () => ({ deltaTime: 1, type: 'controller', channel: 15, controllerType: 11, value: 64 }));
    events.push({ deltaTime: 0, type: 'endOfTrack' });
    const bytes = Uint8Array.from(writeMidi({ header: { format: 0, numTracks: 1, ticksPerBeat: 480 }, tracks: [events] }));
    const sourcePath = join(root, 'large.mid'); await writeFile(sourcePath, bytes);
    const result = await new MediaManager(join(root, 'managed'), projects, new AuthorityManager()).importPaths(projectId, [sourcePath]);
    expect(result.warnings).toEqual([]); expect(result.imported).toHaveLength(1);
    const clip = Object.values(projects.getProject(projectId)!.clips).find(clip => clip.kind === 'midi')!;
    expect(clip.controlOrder).toHaveLength(count); expect(clip.durationTicks).toBe(count * 2 + 1);
    expect(clip.controls[clip.controlOrder[0]]).toMatchObject({ tick: 2, controller: 11, channel: 15, value: 64 / 127 });
    expect(clip.controls[clip.controlOrder.at(-1)!].tick).toBe(count * 2);
  }, 60_000);

  it.each(['note', 'control', 'bend', 'minimum'] as const)('derives imported clip extent from the final %s boundary', async kind => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const projectId = projects.getActiveProjectId()!;
    const events: MidiData['tracks'][number] = [
      { deltaTime: 0, type: 'controller', channel: 0, controllerType: 11, value: 64 },
      { deltaTime: 0, type: 'pitchBend', channel: 0, value: 1024 },
      { deltaTime: 0, type: 'noteOn', channel: 0, noteNumber: 60, velocity: 64 },
      { deltaTime: kind === 'note' ? 5000 : 120, type: 'noteOff', channel: 0, noteNumber: 60, velocity: 32 },
    ];
    if (kind === 'control') events.push({ deltaTime: 6000, type: 'controller', channel: 0, controllerType: 7, value: 100 });
    if (kind === 'bend') events.push({ deltaTime: 7000, type: 'pitchBend', channel: 0, value: -2048 });
    events.push({ deltaTime: 1000, type: 'endOfTrack' });
    const sourcePath = join(root, `${kind}.mid`); await writeFile(sourcePath, Uint8Array.from(writeMidi({ header: { format: 0, numTracks: 1, ticksPerBeat: 480 }, tracks: [events] })));
    const result = await new MediaManager(join(root, 'managed'), projects, new AuthorityManager()).importPaths(projectId, [sourcePath]);
    expect(result.warnings).toEqual([]);
    const clip = Object.values(projects.getProject(projectId)!.clips).find(clip => clip.kind === 'midi')!;
    expect(clip.durationTicks).toBe({ note: 10_000, control: 12_241, bend: 14_241, minimum: 3840 }[kind]);
  });

  it('retains canonical controller sequences across import, undo/redo, save/reload and re-export', async () => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const project = projects.getActiveProject()!;
    const sequence = [[101, 0], [100, 0], [6, 2], [38, 0], [101, 127], [100, 127], [127, 0]];
    const data: MidiData = { header: { format: 0, numTracks: 1, ticksPerBeat: 480 }, tracks: [[
      ...sequence.map(([controllerType, value], i) => ({ deltaTime: i ? 0 : 120, type: 'controller' as const, channel: 15, controllerType, value })), { deltaTime: 0, type: 'endOfTrack' },
    ]] };
    const sourcePath = join(root, 'ordered.mid'); await writeFile(sourcePath, Uint8Array.from(writeMidi(data)));
    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    expect((await media.importPaths(project.id, [sourcePath])).warnings).toEqual([]);
    const clip = Object.values(projects.getProject(project.id)!.clips).find(clip => clip.kind === 'midi')!;
    expect(clip.controlOrder.map(id => [clip.controls[id].controller, Math.round(clip.controls[id].value * 127)])).toEqual(sequence);
    expect(clip.controlOrder.map(id => clip.controls[id].tick)).toEqual(sequence.map(() => 240));
    await projects.undo(project.id); expect(Object.keys(projects.getProject(project.id)!.clips)).toHaveLength(0);
    await projects.redo(project.id);
    const saved = await saveProjectFolder(projects.getProject(project.id)!, join(root, 'Ordered.aimuse'), { appVersion: 'test' });
    const loaded = (await readProjectFolder(saved.projectPath)).project;
    const controls = parseMidi(encodeMidi(loaded).data).tracks.flat().filter(event => event.type === 'controller');
    expect(controls.map(event => [event.controllerType, event.value])).toEqual(sequence);
  });

  it('converts SMF notes, CC, and pitch bends into granular 960 PPQ project entities', async () => {
    const projects = new ProjectService({
      appVersion: 'test',
      checkpointRoot: join(root, 'checkpoints'),
      journal: new RecoveryJournal(join(root, 'recovery')),
      trace: new TransactionTraceStore(join(root, 'traces')),
      audio,
    });
    await projects.initialize();
    const project = projects.getActiveProject()!;

    const midi = new Midi();
    const source = midi.addTrack();
    source.name = 'Lead';
    source.instrument.number = 48;
    source.channel = 2;
    source.addNote({ midi: 64, ticks: 480, durationTicks: 240, velocity: 0.8 });
    source.addCC({ number: 1, ticks: 240, value: 0.5 });
    // @tonejs/midi's writer accepts the raw signed 14-bit value.
    source.addPitchBend({ ticks: 120, value: 2_048 });
    const sourcePath = join(root, 'lead.mid');
    await writeFile(sourcePath, midi.toArray());

    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    const result = await media.importPaths(project.id, [sourcePath]);

    expect(result.warnings).toEqual([]);
    expect(result.imported).toHaveLength(1);
    expect(result.imported[0].asset).toMatchObject({ kind: 'midi', mimeType: 'audio/midi', source: 'import' });

    const imported = projects.getProject(project.id)!;
    const track = Object.values(imported.tracks).find((value) => value.name === 'Lead');
    expect(track).toMatchObject({ kind: 'instrument' });
    expect(imported.devices[track!.deviceIds[0]].soundfont).toEqual({ source: 'generaluser-gs-2.0.3', bank: 0, program: 48 });
    const clip = Object.values(imported.clips).find((value) => value.kind === 'midi' && value.trackId === track?.id);
    expect(clip?.kind).toBe('midi');
    if (!clip || clip.kind !== 'midi') throw new Error('Expected an imported MIDI clip.');

    expect(Object.values(clip.notes)[0]).toMatchObject({ startTick: 960, durationTicks: 480, pitch: 64, channel: 2 });
    expect(Object.values(clip.controls)[0]).toMatchObject({ tick: 480, controller: 1, channel: 2 });
    expect(Object.values(clip.pitchBends)[0]).toMatchObject({ tick: 240, value: 0.25, channel: 2 });
    expect(clip.durationTicks).toBeGreaterThanOrEqual(3_840);
  });

  it.each([0, 1] as const)('preserves controller-only channels, including the first track of format %s', async format => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const project = projects.getActiveProject()!;
    const data: MidiData = { header: { format, numTracks: 1, ticksPerBeat: 480 }, tracks: [[
      { deltaTime: 0, type: 'trackName', text: 'Controller lanes' },
      { deltaTime: 0, type: 'programChange', channel: 15, programNumber: 48 },
      { deltaTime: 120, type: 'controller', channel: 15, controllerType: 11, value: 64 },
      { deltaTime: 120, type: 'pitchBend', channel: 15, value: 4096 },
      { deltaTime: 120, type: 'controller', channel: 9, controllerType: 7, value: 100 },
      { deltaTime: 0, type: 'endOfTrack' },
    ]] };
    const path = join(root, `controls-${format}.mid`); await writeFile(path, Uint8Array.from(writeMidi(data)));
    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); const result = await media.importPaths(project.id, [path]);
    expect(result.warnings).toEqual([]); expect(result.imported).toHaveLength(1);
    const imported = projects.getProject(project.id)!;
    const clips = Object.values(imported.clips).filter(clip => clip.kind === 'midi'); expect(clips).toHaveLength(2);
    const controls = clips.flatMap(clip => Object.values(clip.controls));
    expect(controls).toEqual(expect.arrayContaining([expect.objectContaining({ channel: 15, tick: 240, controller: 11, value: 64 / 127 }), expect.objectContaining({ channel: 9, tick: 720, controller: 7, value: 100 / 127 })]));
    expect(clips.flatMap(clip => Object.values(clip.pitchBends))).toEqual([expect.objectContaining({ channel: 15, tick: 480, value: 0.5 })]);
    for (const clip of clips) {
      expect(Object.values(clip.notes)).toHaveLength(0);
      const channel = Object.values(clip.controls)[0].channel;
      expect(imported.devices[imported.tracks[clip.trackId].deviceIds[0]].soundfont).toMatchObject({ bank: channel === 9 ? 128 : 0, program: channel === 15 ? 48 : 0 });
    }
    await projects.undo(project.id); expect(Object.keys(projects.getProject(project.id)!.clips)).toHaveLength(0);
    await projects.redo(project.id); const restored = projects.getProject(project.id)!;
    for (const clip of clips) expect(restored.clips[clip.id]).toMatchObject({ notes: clip.notes, controls: clip.controls, pitchBends: clip.pitchBends, revision: clip.revision + 1 });
  });

  it('imports program changes as separate instruments without losing held notes or controller state', async () => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const project = projects.getActiveProject()!;
    const data: MidiData = { header: { format: 0, numTracks: 1, ticksPerBeat: 480 }, tracks: [[
      { deltaTime: 0, type: 'programChange', channel: 2, programNumber: 48 },
      { deltaTime: 0, type: 'controller', channel: 2, controllerType: 11, value: 64 },
      { deltaTime: 120, type: 'noteOn', channel: 2, noteNumber: 60, velocity: 100 },
      { deltaTime: 120, type: 'programChange', channel: 2, programNumber: 73 },
      { deltaTime: 0, type: 'noteOn', channel: 2, noteNumber: 67, velocity: 90 },
      { deltaTime: 240, type: 'noteOff', channel: 2, noteNumber: 60, velocity: 50 },
      { deltaTime: 120, type: 'noteOff', channel: 2, noteNumber: 67, velocity: 60 },
      { deltaTime: 0, type: 'endOfTrack' },
    ]] };
    const path = join(root, 'programs.mid'); await writeFile(path, Uint8Array.from(writeMidi(data)));
    const result = await new MediaManager(join(root, 'managed'), projects, new AuthorityManager()).importPaths(project.id, [path]);
    expect(result.warnings).toEqual([]); const imported = projects.getProject(project.id)!;
    const clips = Object.values(imported.clips).filter(clip => clip.kind === 'midi'); expect(clips).toHaveLength(2);
    expect(clips.map(clip => imported.devices[imported.tracks[clip.trackId].deviceIds[0]].soundfont?.program)).toEqual([48, 73]);
    expect(clips.map(clip => Object.values(clip.notes).map(note => [note.startTick, note.durationTicks, note.pitch]))).toEqual([[[240, 720, 60]], [[480, 720, 67]]]);
    for (const clip of clips) expect(Object.values(clip.controls)).toEqual([expect.objectContaining({ tick: 0, controller: 11, value: 64 / 127, channel: 2 })]);
  });

  it.each([false, true])('places a 44.1 kHz WAV at its natural duration through a %s ramp map in a 48 kHz project', async ramp => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const project = projects.getActiveProject()!;
    const first = project.tempoEvents[project.tempoOrder[0]];
    const second = { ...entityBase('tempo'), tick: 960, bpm: 90, curve: 'step' as const };
    const track = createTrack('audio', 'WAV placement', '#14b8a6');
    expect((await projects.apply({ id: createId('tx'), clientOperationId: createId('timing'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Placement tempo', createdAt: nowIso(), operations: [{ kind: 'track.add', track }, { kind: 'tempo.upsert', event: { ...first, bpm: 60, curve: ramp ? 'linear' : 'step' } }, { kind: 'tempo.upsert', event: second }], checkpointPolicy: 'none' })).status).toBe('committed');
    const path = join(root, 'mixed-rate.wav'); const source = new Float32Array(44100).fill(0.2); await writeFile(path, encodeFloat32Wav([source], 44100));
    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager()); const imported = await media.importPaths(project.id, [path]); expect(imported.warnings).toEqual([]);
    const clip = await media.createAudioClip(project.id, imported.imported[0].asset.id, track.id, 480);
    const changed = projects.getProject(project.id)!; const endTick = clip.startTick + clip.durationTicks;
    expect(clip.sourceDurationSamples).toBe(44100);
    expect(ticksToSeconds(changed, endTick) - ticksToSeconds(changed, 480)).toBeGreaterThanOrEqual(1 - 1e-10);
    expect(ticksToSeconds(changed, endTick - 1) - ticksToSeconds(changed, 480)).toBeLessThan(1);
    expect(ticksToSamples(changed, endTick) - ticksToSamples(changed, 480)).toBeGreaterThanOrEqual(48000);
    await projects.undo(project.id); expect(projects.getProject(project.id)!.clips[clip.id]).toBeUndefined();
    await projects.redo(project.id); expect(projects.getProject(project.id)!.clips[clip.id]).toMatchObject({ durationTicks: clip.durationTicks, sourceDurationSamples: 44100 });
  });

  it('places WAV on a new audio track in one undoable edit and creates no orphan on source failure', async () => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const projectId = projects.getActiveProjectId()!;
    const path = join(root, 'place.wav'); await writeFile(path, encodeFloat32Wav([new Float32Array(44100).fill(0.1)], 44100));
    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    const imported = (await media.importPaths(projectId, [path])).imported[0]; const before = projects.getProject(projectId)!;
    const clip = await media.createAudioClip(projectId, imported.asset.id, undefined, 960);
    const placed = projects.getProject(projectId)!;
    expect(placed.revision).toBe(before.revision + 1); expect(placed.tracks[clip.trackId]).toMatchObject({ kind: 'audio', clipIds: [clip.id], createdBy: HUMAN_ACTOR.id });
    expect(clip).toMatchObject({ startTick: 960, durationTicks: 1920, sourceDurationSamples: 44100 });
    await projects.undo(projectId); expect(projects.getProject(projectId)!.tracks[clip.trackId]).toBeUndefined(); expect(projects.getProject(projectId)!.clips[clip.id]).toBeUndefined();
    expect(projects.getProject(projectId)!.assets[imported.asset.id]).toBeDefined();
    await projects.redo(projectId); expect(projects.getProject(projectId)!.tracks[clip.trackId].clipIds).toEqual([clip.id]);
    await writeFile(imported.managedPath, 'bad source'); const failedBefore = projects.getProject(projectId);
    await expect(media.createAudioClip(projectId, imported.asset.id, undefined, 0)).rejects.toThrow('recorded asset identity');
    expect(projects.getProject(projectId)).toEqual(failedBefore);
  });

  it.each(['reading', 'queued'])('uses the committed tempo when placement is %s behind an edit', async phase => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const projectId = projects.getActiveProjectId()!;
    const path = join(root, 'concurrent.wav'); await writeFile(path, encodeFloat32Wav([new Float32Array(44100).fill(0.1)], 44100));
    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    const asset = (await media.importPaths(projectId, [path])).imported[0].asset;
    const before = projects.getProject(projectId)!; const tempo = before.tempoEvents[before.tempoOrder[0]];
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void; const preparing = new Promise<void>(resolve => { entered = resolve; });
    const prepare = audio.prepareProject.bind(audio);
    vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async value => { entered(); await gate; return prepare(value); });
    const tempoEdit = projects.apply({ id: createId('tx'), clientOperationId: createId('tempo'), projectId, actor: HUMAN_ACTOR, label: 'Concurrent tempo', createdAt: nowIso(), checkpointPolicy: 'none', operations: [{ kind: 'tempo.upsert', event: { ...tempo, bpm: 60 }, expectedRevision: tempo.revision }] });
    await preparing;
    let reading!: () => void; const sourceRead = new Promise<void>(resolve => { reading = resolve; });
    const source = projects.getAssetSource.bind(projects);
    vi.spyOn(projects, 'getAssetSource').mockImplementationOnce((...args) => { const result = source(...args); reading(); return result; });
    let submitted!: () => void; const queued = new Promise<void>(resolve => { submitted = resolve; });
    const derive = projects.applyDerived.bind(projects);
    vi.spyOn(projects, 'applyDerived').mockImplementationOnce((...args) => { const result = derive(...args); submitted(); return result; });
    const placement = media.createAudioClip(projectId, asset.id, undefined, 960);
    await (phase === 'reading' ? sourceRead : queued); release(); expect((await tempoEdit).status).toBe('committed');
    const clip = await placement; const placed = projects.getProject(projectId)!;
    expect(clip.durationTicks).toBe(960);
    expect(ticksToSeconds(placed, clip.startTick + clip.durationTicks) - ticksToSeconds(placed, clip.startTick)).toBe(1);
    await projects.undo(projectId); expect(projects.getProject(projectId)!.tracks[clip.trackId]).toBeUndefined();
    expect(projects.getProject(projectId)!.tempoEvents[tempo.id].bpm).toBe(60);
  });

  it.each(['asset replacement', 'source redirection', 'target removal'])('rejects queued placement after %s without a clip or orphan track', async change => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const projectId = projects.getActiveProjectId()!;
    const path = join(root, 'replace.wav'); await writeFile(path, encodeFloat32Wav([new Float32Array(8000).fill(0.1)], 8000));
    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    const asset = (await media.importPaths(projectId, [path])).imported[0].asset;
    const track = createTrack('audio', 'Placement target', '#14b8a6');
    const edit = (operations: Parameters<ProjectService['apply']>[0]['operations']) => projects.apply({ id: createId('tx'), clientOperationId: createId('op'), projectId, actor: HUMAN_ACTOR, label: 'Concurrent edit', createdAt: nowIso(), checkpointPolicy: 'none', operations });
    await edit([{ kind: 'track.add', track }]);
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void; const preparing = new Promise<void>(resolve => { entered = resolve; });
    const prepare = audio.prepareProject.bind(audio);
    vi.spyOn(audio, 'prepareProject').mockImplementationOnce(async value => { entered(); await gate; return prepare(value); });
    const concurrent = edit(change === 'asset replacement'
      ? [{ kind: 'asset.delete', assetId: asset.id }, { kind: 'asset.add', asset: { ...asset, sha256: 'a'.repeat(64) } }]
      : change === 'target removal' ? [{ kind: 'track.delete', trackId: track.id, cascade: true }]
        : [{ kind: 'track.update', trackId: track.id, changes: { name: 'Renamed' } }]);
    await preparing;
    let submitted!: () => void; const queued = new Promise<void>(resolve => { submitted = resolve; });
    const derive = projects.applyDerived.bind(projects);
    vi.spyOn(projects, 'applyDerived').mockImplementationOnce((...args) => { const result = derive(...args); submitted(); return result; });
    const placement = media.createAudioClip(projectId, asset.id, change === 'target removal' ? track.id : undefined, 0);
    const rejection = expect(placement).rejects.toThrow(change === 'target removal' ? 'audio track' : 'Audio asset changed');
    await queued;
    if (change === 'source redirection') projects.registerAssetSource(asset.id, join(root, 'new-location.wav'));
    release(); expect((await concurrent).status).toBe('committed');
    const afterEdit = projects.getProject(projectId); await rejection;
    expect(projects.getProject(projectId)).toEqual(afterEdit); expect(Object.keys(afterEdit!.clips)).toHaveLength(0);
    // The failed builder releases the queue and creates no undo entry.
    expect((await projects.undo(projectId)).status).toBe('committed');
    expect(projects.getProject(projectId)!.tracks[track.id].name).toBe('Placement target');
  });

  it('imports a SoundFont and preserves its selected preset through undo, Save As and a portable pack', async () => {
    const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
    await projects.initialize(); const project = projects.getActiveProject()!;
    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    const result = await media.importPaths(project.id, [bundledSoundFontPath()]);
    expect(result.warnings).toEqual([]); const asset = result.imported[0].asset;
    expect(asset).toMatchObject({ kind: 'soundfont', sha256: BUNDLED_SOUNDFONT.sha256 }); expect(asset.soundfontPresets).toHaveLength(287);
    const device = { ...entityBase('device'), trackId: project.trackOrder[0], format: 'builtin' as const, builtinKind: 'soundfont' as const, name: 'Strings', bypassed: false, degraded: false, latencySamples: 0, parameters: {}, soundfont: { source: 'asset' as const, assetId: asset.id, bank: 0, program: 48 } };
    const tx = { id: createId('tx'), clientOperationId: createId('op'), projectId: project.id, actor: HUMAN_ACTOR, label: 'Choose strings', createdAt: nowIso(), operations: [{ kind: 'device.add' as const, device }], checkpointPolicy: 'none' as const };
    expect((await projects.apply(tx)).status).toBe('committed');
    await projects.undo(project.id); expect(projects.getProject(project.id)!.devices[device.id]).toBeUndefined();
    await projects.redo(project.id); expect(projects.getProject(project.id)!.devices[device.id].soundfont).toEqual(device.soundfont);
    const saved = await saveProjectFolder(projects.getProject(project.id)!, join(root, 'Strings'), { appVersion: 'test', resolveAssetSource: async (entry) => projects.getAssetSource(project.id, entry.id) });
    expect(saved.warnings).toEqual([]);
    const pack = await packProjectFolder(saved.projectPath, join(root, 'Portable'));
    const unpacked = await unpackProjectPack(pack, join(root, 'Restored.aimuse')); const reopened = await readProjectFolder(unpacked);
    expect(reopened.warnings).toEqual([]); expect(reopened.project.devices[device.id].soundfont).toEqual(device.soundfont);
    expect(reopened.project.assets[asset.id]).toMatchObject({ storage: 'embedded', soundfontPresets: asset.soundfontPresets });
    expect((await readFile(join(unpacked, 'assets', asset.sha256))).byteLength).toBe(BUNDLED_SOUNDFONT.byteLength);
  });

  it.skipIf(process.platform !== 'darwin' || process.env.AIMUSE_RUN_MACOS_CODEC_SMOKE !== '1')('admits a real AudioToolbox AAC/M4A file for metadata while keeping compressed decode fail-closed', async () => {
    const projects = new ProjectService({
      appVersion: 'test',
      checkpointRoot: join(root, 'checkpoints'),
      journal: new RecoveryJournal(join(root, 'recovery')),
      trace: new TransactionTraceStore(join(root, 'traces')),
      audio,
    });
    await projects.initialize();
    const project = projects.getActiveProject()!;
    const samples = new Float32Array(12_000);
    for (let index = 0; index < samples.length; index += 1) samples[index] = Math.sin(2 * Math.PI * 220 * index / 48_000) * 0.01;
    const wavPath = join(root, 'synthetic.wav');
    const m4aPath = join(root, 'synthetic.m4a');
    await writeFile(wavPath, encodeFloat32Wav([samples, samples], 48_000));
    const converted = spawnSync('/usr/bin/afconvert', [wavPath, '-o', m4aPath, '-f', 'm4af', '-d', 'aac ', '-b', '128000'], { encoding: 'utf8', shell: false });
    expect(converted.status, converted.stderr).toBe(0);

    const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
    const result = await media.importPaths(project.id, [m4aPath]);
    expect(result.warnings).toEqual([]);
    expect(result.imported[0].asset).toMatchObject({ kind: 'audio', mimeType: 'audio/mp4', sampleRate: 48_000, channels: 2, source: 'import' });
    await expect(media.analyze(project.id, result.imported[0].asset.id)).rejects.toThrow('Compressed-media analysis requires the native audio service');
  });
});
