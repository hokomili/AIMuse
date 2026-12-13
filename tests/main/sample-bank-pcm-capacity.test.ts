import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createProject, entityBase, type MediaAsset, type MidiClip } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { loadSamplerBank } from '../../src/main/sampler-renderer';
import { loadDrumRack } from '../../src/main/drum-rack-renderer';
import * as Inspection from '../../src/main/wav-inspection';
import * as Wav from '../../src/main/wav';
import * as Capacity from '../../src/main/wav-source-capacity';
import { readRenderWav } from '../../src/main/render-wav-source';
import { renderProjectToWav } from '../../src/main/project-renderer';

const control = vi.hoisted(() => ({ limit: undefined as number | undefined, budgets: [] as { readonly reservedBytes: number }[] }));
vi.mock('../../src/main/wav-source-capacity', async importOriginal => {
  const real = await importOriginal<typeof Capacity>();
  return { ...real, WavPcmBankBudget: class extends real.WavPcmBankBudget { constructor() { super(control.limit ?? real.MAX_VERIFIED_WAV_BANK_PCM_BYTES); control.budgets.push(this); } } };
});
const RealCapacity = await vi.importActual<typeof Capacity>('../../src/main/wav-source-capacity');

const run = process.env.AIMUSE_BANK_RUN_ROOT;
if (!run) throw new Error('Explicit owned bank-capacity run root required.');
const root: string = run, files: { path: string; bytes: number; sha256: string }[] = [];
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
async function save(path: string, value: unknown) { const b = Buffer.from(JSON.stringify(value, null, 2) + '\n'); await writeFile(path, b, { flag: 'wx' }); files.push({ path, bytes: b.length, sha256: hash(b) }); }
beforeAll(async () => { await mkdir(join(root, 'profile')); });
beforeEach(() => { control.limit = undefined; control.budgets.length = 0; });
afterEach(async ({ task }) => { vi.restoreAllMocks(); await save(join(root, 'profile', hash(task.name).slice(0, 24) + '.json'), { name: task.name, controlledBankLimit: control.limit, reservedBankBytes: control.budgets.map(x => x.reservedBytes), qualification: 'Focused scalar and actual loader checks. Smaller limits are test module-provider substitutions; parent large-geometry probes retain explicit inspected-header/decoder substitutions.' }); });
afterAll(async () => { await writeFile(join(root, 'bank-capacity-profile-subjects.json'), JSON.stringify({ qualification: 'Current scalar/verified tiny bank integration and two failed-gap rechecks; declared output files only. No actual large file/allocation, old suite, native or acoustic campaign.', files }, null, 2) + '\n', { flag: 'wx' }); });
describe('aggregate decoded WAV bank admission', () => {
  it.each(['sampler', 'drum'] as const)('refuses the second %s source before decoding above the summed PCM limit', async kind => {
    const directory = join(root, 'gap-' + kind); await mkdir(directory);
    const project = createProject('song'), track = project.tracks[project.trackOrder[0]], assets: MediaAsset[] = [];
    for (let i = 0; i < 2; i++) {
      const bytes = Wav.encodeFloat32Wav([Float32Array.of(0.125, -0.25, i / 8, 0.5)], 48000, false), path = join(directory, 'source-' + i + '.wav'); await writeFile(path, bytes, { flag: 'wx' });
      files.push({ path, bytes: bytes.length, sha256: hash(bytes) });
      const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Bank source ' + i, mimeType: 'audio/wav', sha256: hash(bytes), byteLength: bytes.length, storage: 'linked', externalPath: path, channels: 1, sampleRate: 48000, durationSamples: 4 };
      project.assets[asset.id] = asset; assets.push(asset);
    }
    const device = makeBuiltinDevice(track.id, kind === 'sampler' ? 'sampler' : 'drum-rack');
    if (kind === 'sampler') device.sampler = { assetId: assets[0].id, rootNote: 60, keyZones: [{ assetId: assets[1].id, rootNote: 60, lowerKey: 48, upperKey: 72 }] };
    else device.drumRack = { pads: [{ note: 36, assetId: assets[0].id, velocityLayers: [{ assetId: assets[1].id, lower: 0, upper: 0.5 }] }] };
    project.devices[device.id] = device; track.deviceIds.push(device.id);
    const before = JSON.stringify(project); await save(join(directory, 'input.json'), { project, deviceId: device.id });
    const actualHeader = Inspection.inspectWav(await readFile(assets[0].externalPath!)), frames = 268_435_456 / 4;
    vi.spyOn(Inspection, 'inspectWav').mockReturnValue({ ...actualHeader, channels: 1, frames });
    const decoder = vi.spyOn(Wav, 'decodeWav').mockImplementation(() => ({ sampleRate: 48000, channels: 1, frames, data: [Float32Array.of(0.125)] }));
    const error: unknown = await (kind === 'sampler' ? loadSamplerBank(project, device) : loadDrumRack(project, device)).then(() => undefined, (cause: unknown) => cause);
    const unchanged = JSON.stringify(project) === before;
    await save(join(directory, 'observer.json'), { kind, error: error instanceof Error ? { name: error.name, message: error.message } : null, decodeCalls: decoder.mock.calls.length, controlledInspectedFramesPerSource: frames, logicalPcmBytesPerSource: frames * 4, actualDecodedFramesPerSubstitution: 1, inputUnchanged: unchanged, qualification: 'Actual loader/verifier with real tiny identity-bound bytes; inspected geometry and decoder are controlled substitutions. Not a valid large-file/header or physical-memory test.' });
    expect(unchanged).toBe(true);
    expect(error).toBeInstanceOf(Error); expect((error as Error).message).toMatch(/combined decoded Float32 WAV sources.*256 MiB.*sample-bank/i);
    expect(decoder).toHaveBeenCalledTimes(1);
  });
});

const MAX = 268_435_456;
describe('decoded sample-bank scalar reservations', () => {
  it('admits the inclusive production limit without materializing PCM and releases exactly once', () => {
    expect(RealCapacity.MAX_VERIFIED_WAV_BANK_PCM_BYTES).toBe(MAX);
    const b = new RealCapacity.WavPcmBankBudget(); const release = b.reserve({ channels: 2, frames: MAX / 8 });
    expect(b.reservedBytes).toBe(MAX); expect(() => b.reserve({ channels: 1, frames: 1 })).toThrow(/sample-bank limit/); expect(b.reservedBytes).toBe(MAX);
    release(); release(); expect(b.reservedBytes).toBe(0);
  });
  it('sums retained channels, leaves rejection unchanged and reuses only released reservation', () => {
    const b = new RealCapacity.WavPcmBankBudget(64), a = b.reserve({ channels: 2, frames: 4 }), c = b.reserve({ channels: 1, frames: 8 });
    expect(b.reservedBytes).toBe(64); expect(() => b.reserve({ channels: 1, frames: 1 })).toThrow(); expect(b.reservedBytes).toBe(64);
    a(); const d = b.reserve({ channels: 2, frames: 4 }); expect(b.reservedBytes).toBe(64); c(); c(); expect(b.reservedBytes).toBe(32); d(); expect(b.reservedBytes).toBe(0);
  });
  it.each([0, -1, 1.5, NaN, Infinity, MAX + 1])('refuses invalid internal limit %s', limit => { expect(() => new RealCapacity.WavPcmBankBudget(limit)).toThrow(/Invalid decoded WAV sample-bank limit/); });
  it.each([[-1, 1], [0.5, 1], [Number.MAX_SAFE_INTEGER + 1, 1], [1, 0], [1, 1.5], [NaN, 1]])('refuses invalid frames %s channels %s without changing usage', (frames, channels) => {
    const b = new RealCapacity.WavPcmBankBudget(64); b.reserve({ frames: 4, channels: 1 }); expect(() => b.reserve({ frames, channels })).toThrow(/dimensions/); expect(b.reservedBytes).toBe(16);
  });
  it('rejects safe dimension factors before their unsafe product can be admitted', () => {
    const b = new RealCapacity.WavPcmBankBudget(); expect(() => b.reserve({ frames: Number.MAX_SAFE_INTEGER, channels: Number.MAX_SAFE_INTEGER })).toThrow(/sample-bank limit/); expect(b.reservedBytes).toBe(0);
  });
  it('admits zero frames even with a large safe channel dimension without overflow', () => {
    const b = new RealCapacity.WavPcmBankBudget(1); const release = b.reserve({ frames: 0, channels: Number.MAX_SAFE_INTEGER }); expect(b.reservedBytes).toBe(0); release(); expect(b.reservedBytes).toBe(0);
  });
});

let sequence = 0;
async function tiny(kind: 'sampler' | 'drum') {
  const directory = join(root, 'tiny-' + kind + '-' + sequence++); await mkdir(directory);
  const project = createProject('song'), track = project.tracks[project.trackOrder[0]], assets: MediaAsset[] = [], inputs: Buffer[] = [];
  for (let i = 0; i < 2; i++) {
    // Actual signed PCM16: sixteen file-payload bytes become thirty-two Float32 bytes.
    const bytes = Buffer.alloc(60); bytes.write('RIFF'); bytes.writeUInt32LE(52, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(2, 22); bytes.writeUInt32LE(48000, 24); bytes.writeUInt32LE(192000, 28); bytes.writeUInt16LE(4, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(16, 40);
    [4096, -8192, 16384, -1024, i * 1024, 0, 8192, -16384].forEach((x, j) => bytes.writeInt16LE(x, 44 + j * 2));
    const path = join(directory, 'source-' + i + '.wav'); await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); inputs.push(bytes);
    const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Tiny bank ' + i, mimeType: 'audio/wav', sha256: hash(bytes), byteLength: bytes.length, storage: 'linked', externalPath: path, channels: 2, sampleRate: 48000, durationSamples: 4 };
    project.assets[asset.id] = asset; assets.push(asset);
  }
  const device = makeBuiltinDevice(track.id, kind === 'sampler' ? 'sampler' : 'drum-rack');
  if (kind === 'sampler') device.sampler = { assetId: assets[0].id, rootNote: 60, keyZones: [{ assetId: assets[1].id, rootNote: 60, lowerKey: 48, upperKey: 72 }] };
  else device.drumRack = { pads: [{ note: 38, assetId: assets[0].id }, { note: 36, assetId: assets[1].id }] };
  project.devices[device.id] = device; track.deviceIds.push(device.id);
  const note = { ...entityBase('note'), pitch: kind === 'sampler' ? 60 : 36, startTick: 0, durationTicks: 8, channel: 0, velocity: 0.5, releaseVelocity: 0.5, probability: 1 };
  const clip: MidiClip = { ...entityBase('clip'), kind: 'midi', name: 'Tiny bank request', trackId: track.id, startTick: 0, durationTicks: 16, color: track.color, gainDb: 0, muted: false, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, notes: { [note.id]: note }, noteOrder: [note.id], controls: {}, controlOrder: [], pitchBends: {}, pitchBendOrder: [] };
  project.clips[clip.id] = clip; track.clipIds.push(clip.id);
  return { project, device, assets, directory, inputs, load: () => kind === 'sampler' ? loadSamplerBank(project, device) : loadDrumRack(project, device) };
}
describe('actual verified tiny WAV bank admission through controlled smaller budgets', () => {
  it.each(['sampler', 'drum'] as const)('admits exact summed stereo PCM16 payload for %s', async kind => {
    control.limit = 64; const h = await tiny(kind), before = structuredClone(h.project), decode = vi.spyOn(Wav, 'decodeWav'), bank = await h.load();
    expect(bank.sources.size).toBe(2); expect(decode).toHaveBeenCalledTimes(2); expect(control.budgets.map(x => x.reservedBytes)).toEqual([64]); expect(h.project).toEqual(before);
    expect(bank.sources.get(h.assets[0].id)?.data).toEqual([Float32Array.of(0.125, 0.5, 0, 0.25), Float32Array.of(-0.25, -0.03125, 0, -0.5)]);
  });
  it.each(['sampler', 'drum'] as const)('refuses one byte below the summed %s payload before the second decode', async kind => {
    control.limit = 63; const h = await tiny(kind), before = structuredClone(h.project), decode = vi.spyOn(Wav, 'decodeWav');
    await expect(h.load()).rejects.toThrow(/Combined decoded Float32 WAV sources.*sample-bank limit/);
    expect(decode).toHaveBeenCalledTimes(1); expect(control.budgets.map(x => x.reservedBytes)).toEqual([32]); expect(h.project).toEqual(before);
    for (let i = 0; i < 2; i++) expect(await readFile(h.assets[i].externalPath!)).toEqual(h.inputs[i]);
  });
  it.each(['sampler', 'drum'] as const)('counts repeated mappings of one %s asset only once', async kind => {
    control.limit = 32; const h = await tiny(kind);
    if (kind === 'sampler') h.device.sampler!.keyZones![0].assetId = h.assets[0].id;
    else h.device.drumRack!.pads[1].assetId = h.assets[0].id;
    const decode = vi.spyOn(Wav, 'decodeWav'), bank = await h.load(); expect(bank.sources.size).toBe(1); expect(decode).toHaveBeenCalledTimes(1); expect(control.budgets.map(x => x.reservedBytes)).toEqual([32]);
  });
  it.each(['sampler', 'drum'] as const)('keeps separate retained decodes for distinct %s asset IDs sharing bytes and path', async kind => {
    control.limit = 63; const h = await tiny(kind); Object.assign(h.assets[1], { ...h.assets[0], id: h.assets[1].id });
    const decode = vi.spyOn(Wav, 'decodeWav'); await expect(h.load()).rejects.toThrow(/sample-bank limit/); expect(decode).toHaveBeenCalledTimes(1); expect(control.budgets.map(x => x.reservedBytes)).toEqual([32]);
  });
  it.each(['sampler', 'drum'] as const)('starts a fresh independent budget for each %s bank load', async kind => {
    control.limit = 64; const h = await tiny(kind), a = await h.load(), b = await h.load(); expect(a.sources).not.toBe(b.sources); expect(control.budgets).toHaveLength(2); expect(control.budgets[0]).not.toBe(control.budgets[1]); expect(control.budgets.map(x => x.reservedBytes)).toEqual([64, 64]);
  });
  it.each(['sampler', 'drum'] as const)('preserves existing destination and project on actual %s render admission failure', async kind => {
    control.limit = 63; const h = await tiny(kind), destination = join(h.directory, 'preserved-destination.wav'), sentinel = Buffer.from('Existing bank-capacity destination; opaque bytes.\n');
    await writeFile(destination, sentinel, { flag: 'wx' }); await save(join(h.directory, 'attempt.json'), { project: h.project, destination, endTick: 16 }); const before = structuredClone(h.project), decode = vi.spyOn(Wav, 'decodeWav');
    await expect(renderProjectToWav({ project: h.project, destination, endTick: 16 })).rejects.toThrow(/sample-bank limit/);
    expect(decode).toHaveBeenCalledTimes(1); expect(h.project).toEqual(before); const after = await readFile(destination); expect(after).toEqual(sentinel); files.push({ path: destination, bytes: after.length, sha256: hash(after) });
  });
});
describe('verified bytes and decoder ownership precede bank retention', () => {
  it('keeps identity failure before inspection, reservation and decoding even when the budget is full', async () => {
    const h = await tiny('sampler'), b = new RealCapacity.WavPcmBankBudget(32); b.reserve({ channels: 2, frames: 4 }); h.assets[0].sha256 = '0'.repeat(64);
    const reserve = vi.spyOn(b, 'reserve'), inspect = vi.spyOn(Inspection, 'inspectWav'), decode = vi.spyOn(Wav, 'decodeWav');
    await expect(readRenderWav(h.project, h.assets[0], undefined, b)).rejects.toThrow(/recorded asset identity/); expect(reserve).not.toHaveBeenCalled(); expect(inspect).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled(); expect(b.reservedBytes).toBe(32);
  });
  it('keeps the per-source decoded cap before the bank reservation', async () => {
    const h = await tiny('sampler'), b = new RealCapacity.WavPcmBankBudget(32), header = Inspection.inspectWav(h.inputs[0]);
    vi.spyOn(Inspection, 'inspectWav').mockReturnValue({ ...header, channels: 1, frames: MAX / 4 + 1 }); const reserve = vi.spyOn(b, 'reserve'), decode = vi.spyOn(Wav, 'decodeWav');
    await expect(readRenderWav(h.project, h.assets[0], undefined, b)).rejects.toThrow(/256 MiB per-source limit/); expect(reserve).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled(); expect(b.reservedBytes).toBe(0);
  });
  it('keeps unsupported WAV format refusal before bank reservation', async () => {
    const h = await tiny('sampler'), b = new RealCapacity.WavPcmBankBudget(32), header = Inspection.inspectWav(h.inputs[0]);
    vi.spyOn(Inspection, 'inspectWav').mockReturnValue({ ...header, channels: 3 }); const reserve = vi.spyOn(b, 'reserve'), decode = vi.spyOn(Wav, 'decodeWav');
    await expect(readRenderWav(h.project, h.assets[0], undefined, b)).rejects.toThrow(/mono\/stereo WAV/); expect(reserve).not.toHaveBeenCalled(); expect(decode).not.toHaveBeenCalled(); expect(b.reservedBytes).toBe(0);
  });
  it('accounts actual inspected geometry rather than stale catalogue dimensions and preserves uppercase identity', async () => {
    const h = await tiny('sampler'), b = new RealCapacity.WavPcmBankBudget(32); Object.assign(h.assets[0], { channels: 1, durationSamples: 1, sha256: h.assets[0].sha256.toUpperCase() }); const before = structuredClone(h.project);
    const decoded = await readRenderWav(h.project, h.assets[0], undefined, b); expect(decoded.channels).toBe(2); expect(decoded.frames).toBe(4); expect(b.reservedBytes).toBe(32); expect(h.project).toEqual(before);
  });
  it('releases an admitted reservation on a decoder error and preserves the error message for a later attempt', async () => {
    const h = await tiny('sampler'), b = new RealCapacity.WavPcmBankBudget(32), decode = vi.spyOn(Wav, 'decodeWav').mockImplementation(() => { throw new Error('Controlled decoder failure after admission.'); });
    await expect(readRenderWav(h.project, h.assets[0], undefined, b)).rejects.toThrow('Tiny bank 0: Controlled decoder failure after admission.'); expect(b.reservedBytes).toBe(0);
    decode.mockRestore(); const decoded = await readRenderWav(h.project, h.assets[0], undefined, b); expect(decoded.frames).toBe(4); expect(b.reservedBytes).toBe(32);
  });
});
