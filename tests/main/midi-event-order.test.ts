import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseMidi } from 'midi-file';
import { applyHistoryPatches, applyProjectTransaction, createProject, entityBase, validateProjectIntegrity, type AIMuseProject, type Device, type MidiClip } from '@aimuse/core';
import { DEFAULT_SOUNDFONT } from '../../src/common/soundfont-library';
import { orderedMidiBends, orderedMidiControls } from '../../src/common/midi-event-order';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { encodeMidi } from '../../src/main/midi-export';
import { decodeWav, encodeFloat32Wav } from '../../src/main/wav';
import { readProjectFolder, saveProjectFolder } from '../../src/main/persistence';

const kinds = ['guide', 'subtractive-synth', 'sampler', 'drum-rack', 'soundfont'] as const;
const actor = { id: 'human-local', kind: 'human' as const, name: 'You', color: '#fff' };

describe('canonical MIDI event ordering', () => {
  let root: string; let sequence = 0;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'aimuse-midi-order-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  async function fixture(kind: typeof kinds[number] = 'guide') {
    const project = createProject('song'); const track = project.tracks[project.trackOrder[0]];
    const note = { ...entityBase('note'), startTick: 0, durationTicks: 240, pitch: 60, velocity: 0.8, releaseVelocity: 0.5, channel: 0, probability: 1 };
    const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Ordered phrase', trackId: track.id, startTick: 0, durationTicks: 960, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: true, loopLengthTicks: 480, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
    const controls = [1, 0.25].map(value => ({ ...entityBase('cc'), tick: 0, controller: 11, value, channel: 0 }));
    const bends = [0, 1].map(value => ({ ...entityBase('bend'), tick: 0, value, channel: 0 }));
    clip.controls = Object.fromEntries(controls.map(event => [event.id, event])); clip.controlOrder = controls.map(event => event.id).reverse();
    clip.pitchBends = Object.fromEntries(bends.map(event => [event.id, event])); clip.pitchBendOrder = bends.map(event => event.id).reverse();
    project.clips[clip.id] = clip; track.clipIds.push(clip.id);
    if (kind !== 'guide') {
      const device: Device = { ...entityBase('device'), name: kind, trackId: track.id, format: 'builtin', builtinKind: kind, bypassed: false, degraded: false, latencySamples: 0, parameters: {} };
      if (kind === 'soundfont') device.soundfont = { ...DEFAULT_SOUNDFONT };
      if (kind === 'sampler' || kind === 'drum-rack') {
        const tone = Float32Array.from({ length: 48000 }, (_, i) => 0.4 * Math.sin(2 * Math.PI * 400 * i / 48000));
        const bytes = encodeFloat32Wav([tone], 48000); const path = join(root, `sample-${sequence++}.wav`); await writeFile(path, bytes);
        const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Tone.wav', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path, sampleRate: 48000, channels: 1, durationSamples: tone.length };
        project.assets[asset.id] = asset;
        if (kind === 'sampler') device.sampler = { assetId: asset.id, rootNote: 60 };
        else device.drumRack = { pads: [{ note: 60, assetId: asset.id, gainDb: 0 }] };
      }
      project.devices[device.id] = device; track.deviceIds.push(device.id);
    }
    validateProjectIntegrity(project);
    return { project, clip, controls, bends };
  }
  async function render(project: AIMuseProject, startTick = 0) {
    const destination = join(root, `${sequence++}.wav`);
    await renderProjectToWav({ project, destination, startTick, endTick: 960 });
    return decodeWav(await readFile(destination)).data;
  }
  const samePcm = (actual: Float32Array[], expected: Float32Array[]) => actual.every((channel, c) => channel.length === expected[c].length && channel.every((value, i) => value === expected[c][i]));

  it.each(['control', 'bend'] as const)('orders %s chronologically, preserves ties and rejects incomplete or duplicate lists', async kind => {
    const { clip } = await fixture();
    const order = kind === 'control' ? clip.controlOrder : clip.pitchBendOrder;
    const records = kind === 'control' ? clip.controls : clip.pitchBends;
    const read = () => kind === 'control' ? orderedMidiControls(clip) : orderedMidiBends(clip);
    const original = structuredClone(clip);
    expect(read().map(event => event.id)).toEqual(order); expect(clip).toEqual(original);
    records[order[0]].tick = 100;
    expect(read().map(event => event.id)).toEqual([...order].reverse());
    const last = order.pop()!; expect(read).toThrow(/invalid .* order/); order.push(last);
    order.push(last); expect(read).toThrow(/invalid .* order/); order.pop();
    order[0] = 'missing'; expect(read).toThrow(/invalid .* order/);
  });

  it.each(kinds)('%s resolves equal-tick controls and bends by saved order through loops and crop', async kind => {
    const { project, clip, controls, bends } = await fixture(kind);
    const authored = await render(project);
    const cropped = await render(project, 480);
    expect(samePcm(cropped, authored.map(channel => channel.slice(12000)))).toBe(true);
    expect(authored[0].some(value => Math.abs(value) > 0.001)).toBe(true);
    clip.controls = { [controls[0].id]: controls[0] }; clip.controlOrder = [controls[0].id];
    clip.pitchBends = { [bends[0].id]: bends[0] }; clip.pitchBendOrder = [bends[0].id];
    expect(samePcm(authored, await render(project))).toBe(true);
  });

  it('exports simultaneous controls and bends in saved order in each loop', async () => {
    const { project, clip } = await fixture();
    const data = parseMidi(encodeMidi(project).data);
    let ticks = 0;
    const events = data.tracks[1].map(event => ({ event, ticks: ticks += event.deltaTime })).filter(({ event }) => event.type === 'controller' || event.type === 'pitchBend');
    expect(events.map(({ event, ticks }) => [ticks, event.type, 'value' in event ? event.value : undefined])).toEqual([
      [0, 'controller', 31], [0, 'controller', 127], [0, 'pitchBend', 8191], [0, 'pitchBend', 0],
      [480, 'controller', 31], [480, 'controller', 127], [480, 'pitchBend', 8191], [480, 'pitchBend', 0],
    ]);
    expect(clip.controlOrder).not.toEqual(Object.keys(clip.controls));
  });

  it('keeps audio and MIDI stable after deleting an earlier event, undo, save and reload', async () => {
    const { project, clip } = await fixture();
    clip.controls = Object.fromEntries(clip.controlOrder.map(id => [id, clip.controls[id]]));
    clip.pitchBends = Object.fromEntries(clip.pitchBendOrder.map(id => [id, clip.pitchBends[id]]));
    const expectedAudio = await render(project); const expectedMidi = encodeMidi(project).data;
    const tx = applyProjectTransaction(project, { id: 'delete-early', clientOperationId: 'delete-early', projectId: project.id, actor, label: 'Delete earlier tied events', createdAt: new Date().toISOString(), operations: [
      { kind: 'midi.control.delete', clipId: clip.id, eventId: clip.controlOrder[0] },
      { kind: 'midi.pitch-bend.delete', clipId: clip.id, eventId: clip.pitchBendOrder[0] },
    ] }, { authenticatedActor: actor });
    const undone = applyHistoryPatches(tx.project, tx.inversePatches, actor, 'Undo', 'undo', tx.patches);
    validateProjectIntegrity(undone);
    expect(samePcm(await render(undone), expectedAudio)).toBe(true);
    expect(encodeMidi(undone).data).toEqual(expectedMidi);
    const saved = await saveProjectFolder(undone, join(root, 'Ordered.aimuse'), { appVersion: 'test' });
    const loaded = (await readProjectFolder(saved.projectPath)).project;
    expect(samePcm(await render(loaded), expectedAudio)).toBe(true);
    expect(encodeMidi(loaded).data).toEqual(expectedMidi);
    const redone = applyHistoryPatches(loaded, tx.patches, actor, 'Redo', 'redo', tx.inversePatches);
    expect(samePcm(await render(redone), await render(tx.project))).toBe(true);
  });
});
