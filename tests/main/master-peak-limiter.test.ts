import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createProject, entityBase, normalizeTrackAutomationValue, type AIMuseProject, type Track } from '@aimuse/core';
import { normalizeLoudness } from '../../src/main/loudness-normalization';
import { measureLoudness } from '../../src/main/loudness';
import { estimateTruePeak } from '../../src/main/true-peak';
import * as peakTools from '../../src/main/true-peak';
import * as wavTools from '../../src/main/wav';
import { decodeWav, encodeFloat32Wav, type DecodedWav } from '../../src/main/wav';
import { inspectWav } from '../../src/main/wav-inspection';
const common = Object.values(import.meta.glob('../../src/common/master-peak-limiter.ts', { eager: true }))[0] as typeof import('../../src/common/master-peak-limiter') | undefined;
const dsp = Object.values(import.meta.glob('../../src/main/master-peak-limiter.ts', { eager: true }))[0] as typeof import('../../src/main/master-peak-limiter') | undefined;
const setting = { enabled: true as const, ceilingDbtp: -1 }, ceiling = 10 ** (-1 / 20);
const pcm = (data: Float32Array[], sampleRate = 48000): DecodedWav => ({ data, channels: data.length, frames: data[0]?.length ?? 0, sampleRate });
const sine = (frames = 2400, amplitude = 0.2) => Float32Array.from({ length: frames }, (_, n) => amplitude * Math.sin(n * 0.11));
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function master(project: AIMuseProject): Track { return Object.values(project.tracks).find(track => track.kind === 'master')!; }
// Independent direct convolution of the documented dyadic FIR coefficients,
// without the product's circular history, detector, or gain implementation.
const phases = [
  [14,90,-161,272,-487,1125,7964,-838,390,-218,122,-68],
  [-239,240,-424,730,-1364,3810,6388,-1641,832,-477,271,-155],
  [-155,271,-477,832,-1641,6388,3810,-1364,730,-424,240,-239],
  [-68,122,-218,390,-838,7964,1125,-487,272,-161,90,14],
].map(phase => phase.map(coefficient => coefficient / 8192));
function directPeak(decoded: DecodedWav): number {
  let peak = 0;
  for (const channel of decoded.data) {
    for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
    for (let frame = 0; frame < decoded.frames + 11; frame++) for (const phase of phases) {
      let value = 0;
      for (let tap = 0; tap < 12; tap++) { const index = frame - tap; if (index >= 0 && index < decoded.frames) value += phase[tap] * channel[index]; }
      peak = Math.max(peak, Math.abs(value));
    }
  }
  return peak;
}
function lane(project: AIMuseProject, track: Track, parameter: 'gainDb' | 'pan', value: number) {
  const point = { ...entityBase('point'), tick: 0, value, curve: 'hold' as const };
  const result = { ...entityBase('lane'), trackId: track.id, target: { kind: 'track' as const, parameter }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
  project.automationLanes[result.id] = result; track.automationLaneIds.push(result.id);
}

describe('optional linked master estimated-peak limiter math', () => {
  const evidence = process.env.AIMUSE_LIMITER_EVIDENCE_DIR, cases: unknown[] = [];
  let serial = 0, root: string, observations: unknown[], files: Map<string, Buffer>;
  beforeEach(async () => {
    root = evidence ? join(evidence, 'math', 'case-' + serial++) : await mkdtemp(join(tmpdir(), 'aimuse-limiter-math-'));
    await mkdir(root, { recursive: true }); observations = []; files = new Map();
  });
  afterEach(async () => {
    const subjects = [];
    files.set('input-and-result.json', Buffer.from(JSON.stringify({ observations, qualification: 'Pure synthetic PCM/WAV math; no native/device/playback/reference-meter process.' }, null, 2) + '\n'));
    for (const [name, bytes] of files) { const path = join(root, name); await writeFile(path, bytes, { flag: 'wx' }); subjects.push({ path, bytes: bytes.length, sha256: digest(bytes) }); }
    const path = join(root, 'subjects.json'), bytes = Buffer.from(JSON.stringify({ title: expect.getState().currentTestName, subjects, absent: [] }, null, 2) + '\n');
    await writeFile(path, bytes, { flag: 'wx' }); cases.push({ title: expect.getState().currentTestName, subjects: { path, bytes: bytes.length, sha256: digest(bytes) } });
    if (evidence) await writeFile(join(evidence, 'math', 'case-index.json'), JSON.stringify({ cases }, null, 2) + '\n');
  });
  function ready() { expect(typeof dsp?.limitMasterPeak).toBe('function'); expect(typeof common?.masterPeakLimiterRequest).toBe('function'); }
  function limit(decoded: DecodedWav, ceilingDbtp = -1) {
    ready(); files.set('input-' + files.size + '.wav', encodeFloat32Wav(decoded.data, decoded.sampleRate, false));
    const before = decoded.data.map(channel => channel.slice()), result = dsp!.limitMasterPeak(decoded, { enabled: true, ceilingDbtp }, -14);
    const actual = decodeWav(result.wav); files.set('output-' + files.size + '.wav', result.wav); observations.push(result.report, result.warnings);
    expect(decoded.data).toEqual(before); expect([actual.frames, actual.channels, actual.sampleRate]).toEqual([decoded.frames, decoded.channels, decoded.sampleRate]);
    expect(directPeak(actual)).toBeLessThanOrEqual(10 ** (ceilingDbtp / 20)); expect(result.report.encodedOutputPeak.amplitude).toBeCloseTo(directPeak(actual), 12);
    expect(result.report.outputLoudness).toEqual(measureLoudness(actual)); expect(result.report.clippedSamples).toBe(0); expect(result.report.verificationPasses).toBeLessThanOrEqual(3);
    return { ...result, actual };
  }
  it('[676 baseline] exposes bounded limiter settings and linked PCM implementation', () => { ready(); expect(common!.MasterPeakLimiterSettingsSchema.parse(setting)).toEqual(setting); limit(pcm([Float32Array.of(2, -2)])); });
  it('[676 baseline] inserts limiter after master normalization', () => {
    const project = createProject('song'); master(project).gainDb = 12;
    const decoded = pcm([sine(), sine()]), result = normalizeLoudness(decoded, -8, master(project), { project, startTick: 0 }, [], setting);
    observations.push(result.loudness, result.warnings); files.set('baseline-normalizer.wav', result.wav);
    expect(result.loudness.limiter?.settings).toEqual(setting); expect(directPeak(decodeWav(result.wav))).toBeLessThanOrEqual(ceiling);
  });
  it('[676 baseline legacy] renders absent deterministic vector', () => {
    const project = createProject('song'); master(project).gainDb = 9; master(project).pan = 0.25;
    const result = normalizeLoudness(pcm([sine(1000, 0.8), sine(1000, -0.4)]), -8, master(project), { project, startTick: 0 });
    files.set('legacy.wav', result.wav); observations.push({ wavSha256: digest(result.wav), loudness: result.loudness, warnings: result.warnings });
    expect(result.loudness).not.toHaveProperty('limiter');
  });
  it.each([-12, -1, 0])('admits bounded explicit ceiling %s and detached settings', value => {
    ready(); const input = { kind: 'master', format: 'wav', masterPeakLimiter: { enabled: true, ceilingDbtp: value } };
    const result = common!.masterPeakLimiterRequest(input, true); input.masterPeakLimiter.ceilingDbtp = -4; expect(result).toEqual({ enabled: true, ceilingDbtp: value });
    expect(common!.MasterPeakLimiterSettingsSchema.parse({ enabled: false })).toEqual({ enabled: false });
    limit(pcm([Float32Array.of(4, -2)]), value);
  });
  it.each([NaN, Infinity, -Infinity, -12.0001, 0.0001, '-1', null, undefined])('refuses invalid enabled ceiling %s before PCM', value => {
    ready(); expect(() => common!.masterPeakLimiterRequest({ kind: 'master', masterPeakLimiter: { enabled: true, ceilingDbtp: value } }, true)).toThrow(/finite estimated ceiling/);
  });
  it('refuses unknown, inherited and nonhuman settings without coercion or implicit enablement', () => {
    ready();
    for (const settings of [{ ceilingDbtp: -1 }, { enabled: 'true', ceilingDbtp: -1 }, { ...setting, attackMs: 2 }, null, []]) expect(() => common!.masterPeakLimiterRequest({ kind: 'master', masterPeakLimiter: settings }, true)).toThrow();
    expect(() => common!.masterPeakLimiterRequest(Object.create({ kind: 'master', masterPeakLimiter: setting }), true)).toThrow(/own/);
    expect(() => common!.masterPeakLimiterRequest({ kind: 'master', masterPeakLimiter: Object.assign(Object.create({ enabled: true }), { ceilingDbtp: -1 }) }, true)).toThrow(/explicit/);
    for (const enabled of [true, false]) expect(() => common!.masterPeakLimiterRequest({ kind: 'master', masterPeakLimiter: { enabled, ceilingDbtp: -1 } }, false)).toThrow(/trusted human/);
    expect(common!.masterPeakLimiterRequest({ kind: 'stems' }, false)).toBeUndefined();
  });
  for (const rate of [44100, 48000, 96000]) {
    it('keeps silence, empty PCM and actual timing at ' + rate, () => {
      for (const frames of [0, 1, 17, 300]) {
        const result = limit(pcm([new Float32Array(frames)], rate));
        expect(result.actual.data[0].every(value => value === 0)).toBe(true);
        expect(result.report).toMatchObject({ maximumDynamicGainReductionDb: 0, safetyAttenuationDb: 0, inputPeak: { amplitude: 0, dbtp: null }, outputLoudness: { integratedLufs: null }, outputMinusTargetLufs: null });
        expect(result.report.lookahead.frames).toBe(Math.round(rate * 0.005)); expect(result.report.release.frames).toBe(Math.round(rate * 0.05));
        expect(result.report.lookahead.envelopeFrames + 11).toBe(result.report.lookahead.frames);
      }
    });
    it('preserves boundary impulse alignment, zeros and exact cues at ' + rate, () => {
      for (const frame of [0, 1, 399]) {
        ready(); const values = new Float32Array(400); values[frame] = -4;
        const result = dsp!.limitMasterPeak(pcm([values], rate), setting, -14, [{ id: 3, frame: 0, label: 'Start é' }, { id: 4, frame: 399 }]);
        files.set('boundary-' + frame + '.wav', result.wav); observations.push(result.report);
        const actual = decodeWav(result.wav).data[0]; expect(actual.length).toBe(400); expect(actual[frame]).toBeLessThan(0); expect(Math.abs(actual[frame])).toBeLessThanOrEqual(ceiling);
        expect(actual.every((value, index) => index === frame || value === 0)).toBe(true);
        expect(inspectWav(result.wav).sampleCues).toEqual([{ id: 3, frame: 0, label: 'Start é' }, { id: 4, frame: 399 }]);
      }
    });
    it('limits analytic quarter-rate intersample crests at ' + rate, () => {
      const tone = Float32Array.from({ length: 400 }, (_, n) => 1.2 * (0.5 - 0.5 * Math.cos(2 * Math.PI * n / 399)) * Math.sin(Math.PI * n / 2 + Math.PI / 4));
      expect(Math.max(...tone.map(Math.abs))).toBeLessThan(0.85); expect(directPeak(pcm([tone], rate))).toBeGreaterThan(1.1);
      const result = limit(pcm([tone], rate)); expect(result.report.maximumDynamicGainReductionDb).toBeGreaterThan(0);
    });
    it('links stereo and antiphase without cancellation or channel normalization at ' + rate, () => {
      const left = sine(3000, 2), right = Float32Array.from(left, value => value * -0.25);
      const result = limit(pcm([left, right], rate)); expect(result.report.maximumDynamicGainReductionDb).toBeGreaterThan(0);
      expect(result.actual.data[1]).toEqual(Float32Array.from(result.actual.data[0], value => value * -0.25));
      const swapped = limit(pcm([right, left], rate)); expect(swapped.actual.data).toEqual([result.actual.data[1], result.actual.data[0]]);
    });
    it('preserves quiet PCM exactly with no gain or safety attenuation at ' + rate, () => {
      const values = sine(900, 0.1), result = limit(pcm([values, values.slice()], rate));
      expect(result.actual.data).toEqual([values, values]); expect(result.report.maximumDynamicGainReductionDb).toBe(0); expect(result.report.safetyAttenuationDb).toBe(0);
      expect(result.wav).toEqual(encodeFloat32Wav([values, values], rate, false));
    });
  }
  it('uses varying transient gain with bounded advance and exponential 50ms recovery', () => {
    ready(); const values = new Float32Array(16000).fill(0.1); values[3000] = 4;
    const result = dsp!.applyLinkedMasterPeakDynamics(pcm([values]), setting); observations.push({ report: { ...result, pcm: undefined }, gains: [2000, 2800, 3000, 4000, 12000].map(frame => [frame, result.pcm.data[0][frame] / values[frame]]) });
    files.set('dynamic.wav', encodeFloat32Wav(result.pcm.data, 48000, false));
    expect(result.pcm.data[0][2000]).toBe(values[2000]); expect(result.pcm.data[0][3000] / values[3000]).toBeLessThan(0.23);
    const gainA = result.pcm.data[0][4000] / values[4000], gainB = result.pcm.data[0][6400] / values[6400];
    expect(gainA).toBeGreaterThan(0.23); expect((1 - gainB) / (1 - gainA)).toBeCloseTo(Math.exp(-1), 5);
    expect(result.pcm.data[0][12000]).toBeGreaterThan(result.pcm.data[0][4000]);
  });
  it('verifies actual unclamped encoding with separate uniform safety attenuation', () => {
    ready(); const values = Float32Array.of(2, -1, 0, 0.25), before = values.slice();
    const result = dsp!.verifyMasterPeakWav(pcm([values]), -1); const actual = decodeWav(result.wav);
    files.set('safety.wav', result.wav); observations.push({ ...result, wav: undefined });
    expect(values).toEqual(before); expect(result.safetyPasses).toBe(1); expect(result.verificationPasses).toBe(2); expect(result.safetyAttenuationDb).toBeGreaterThan(6);
    expect(directPeak(actual)).toBeLessThanOrEqual(ceiling); expect(actual.data[0][2]).toBe(0);
    expect(actual.data[0][1]).toBe(actual.data[0][0] * -0.5); expect(actual.data[0][3]).toBe(actual.data[0][0] * 0.125);
    const factor = ceiling * (1 - common!.MASTER_PEAK_LIMITER_SAFETY_GUARD) / directPeak(pcm([values]));
    expect(actual.data[0]).toEqual(Float32Array.from(values, value => value * factor));
    expect(result.safetyAttenuationDb).toBeCloseTo(-20 * Math.log10(factor), 10);
  });
  it('stops after three actual encodings under a controlled impossible-estimate response', () => {
    ready(); const originalPeak = peakTools.estimateTruePeak, originalEncode = wavTools.encodeFloat32Wav;
    const encoded = vi.spyOn(wavTools, 'encodeFloat32Wav').mockImplementation((...args) => {
      expect(args[2]).toBe(false); const result = originalEncode(...args); files.set('refused-encoded-pass-' + files.size + '.wav', result); return result;
    });
    const measured = vi.spyOn(peakTools, 'estimateTruePeak').mockImplementation(decoded => ({ ...originalPeak(decoded), amplitude: 2, dbtp: 20 * Math.log10(2) }));
    try {
      expect(() => dsp!.verifyMasterPeakWav(pcm([Float32Array.of(2, -1)]), -1)).toThrow(/three encoded verification passes/);
      expect(encoded).toHaveBeenCalledTimes(3); expect(measured).toHaveBeenCalledTimes(3);
      observations.push({ controlledImpossibleEstimate: true, actualEncodingPasses: encoded.mock.calls.length, claim: 'Bounded failure only; overridden estimates do not establish a peak measurement or successful ceiling.' });
    } finally { measured.mockRestore(); encoded.mockRestore(); }
  });
  it('handles two-sample DC crests and full-scale ceilings without using clipping', () => {
    const decoded = pcm([Float32Array.of(1, 1)]); expect(directPeak(decoded)).toBeCloseTo(4 / Math.PI, 1);
    const result = limit(decoded, 0); expect(result.actual.data[0][0]).toBeLessThan(1); expect(result.actual.data[0][1]).toBeLessThan(1);
    expect(result.report.maximumDynamicGainReductionDb).toBeGreaterThan(1.5);
  });
  it('limits only the selected backing-buffer view and preserves adjacent samples', () => {
    const backing = Float32Array.of(100, -100, 2, -2, 100, -100), before = backing.slice();
    const result = limit(pcm([backing.subarray(2, 4)])); expect(backing).toEqual(before); expect(result.actual.frames).toBe(2);
  });
  it.each([NaN, Infinity, -Infinity])('rejects nonfinite PCM %s without mutation or output', value => {
    ready(); const input = pcm([Float32Array.of(0.1, value)]), before = input.data[0].slice();
    expect(() => dsp!.limitMasterPeak(input, setting, -14)).toThrow(/non-finite/); expect(input.data[0]).toEqual(before);
  });
  it('rejects malformed dimensions, rates, duration, settings and target before a success claim', () => {
    ready();
    for (const input of [pcm([], 48000), pcm([new Float32Array(3)], 8000), pcm([new Float32Array(1), new Float32Array(1), new Float32Array(1)]), { ...pcm([new Float32Array(1)]), frames: 2 }, { ...pcm([new Float32Array(1)]), frames: 48000 * 1800 + 1 }, { ...pcm([new Float32Array(1)]), data: [new Float64Array(1)] }]) expect(() => dsp!.limitMasterPeak(input as DecodedWav, setting, -14)).toThrow();
    expect(() => dsp!.limitMasterPeak(pcm([sine()]), setting, NaN)).toThrow(/finite/);
    expect(() => dsp!.limitMasterPeak(pcm([sine()]), { enabled: true, ceilingDbtp: 1 }, -14)).toThrow();
  });
  for (const layout of ['stereo', 'mono'] as const) it('runs after authored gain, pan and ' + layout + ' conversion while retaining old sample-cap meanings', () => {
    const project = createProject('song'); project.settings.channelLayout = layout; const track = master(project); track.gainDb = 18; track.pan = 0.5;
    const source = pcm([sine(1000, 0.2), sine(1000, -0.05)]), before = structuredClone(project);
    const plain = normalizeLoudness(structuredClone(source), -8, track, { project, startTick: 0 });
    const enabled = normalizeLoudness(structuredClone(source), -8, track, { project, startTick: 0 }, [], setting);
    files.set('plain.wav', plain.wav); files.set('limited.wav', enabled.wav); observations.push(plain.loudness, enabled.loudness, enabled.warnings);
    const { limiter, output, clippedSamples, ...other } = enabled.loudness;
    const { output: oldOutput, clippedSamples: oldClips, ...oldOther } = plain.loudness;
    expect(other).toEqual(oldOther); expect(oldClips).toBeGreaterThan(0); expect(oldOutput.samplePeak).toBe(1); expect(clippedSamples).toBe(0);
    expect(limiter?.inputPeak.amplitude).toBeGreaterThan(1); expect(limiter?.maximumDynamicGainReductionDb).toBeGreaterThan(0); expect(output).toEqual(limiter?.outputLoudness);
    expect(decodeWav(enabled.wav).channels).toBe(layout === 'mono' ? 1 : 2); expect(directPeak(decodeWav(enabled.wav))).toBeLessThanOrEqual(ceiling);
    expect(project).toEqual(before); expect(enabled.warnings.some(value => /no makeup gain/.test(value))).toBe(true);
  });
  it('uses captured range automation before limiting and leaves authored controls unchanged', () => {
    const project = createProject('song'), track = master(project); track.gainDb = -40; track.pan = -1;
    lane(project, track, 'gainDb', normalizeTrackAutomationValue('gainDb', 12)); lane(project, track, 'pan', normalizeTrackAutomationValue('pan', 0.5)); const before = structuredClone(project);
    const source = pcm([sine(), sine(2400, -0.1)]), result = normalizeLoudness(source, -8, track, { project, startTick: 240 }, [], setting);
    files.set('automated.wav', result.wav); observations.push(result.loudness);
    expect(result.loudness.masterAutomation).toEqual(['gainDb', 'pan']); expect(result.loudness.limiter?.inputPeak.amplitude).toBeGreaterThan(1);
    expect(directPeak(decodeWav(result.wav))).toBeLessThanOrEqual(ceiling); expect(project).toEqual(before);
  });
  it('preserves mute and exact off/absent bytes, warnings, diagnostics and cues', () => {
    const project = createProject('song'), track = master(project); track.gainDb = 12; const source = pcm([sine(900), sine(900, -0.1)]);
    const cues = [{ id: 8, frame: 0 }, { id: 9, frame: 899, label: 'Tail' }];
    const plain = normalizeLoudness(structuredClone(source), -8, track, { project, startTick: 0 }, cues);
    for (const settings of [{ enabled: false as const }, { enabled: false as const, ceilingDbtp: -12 }]) {
      const off = normalizeLoudness(structuredClone(source), -8, track, { project, startTick: 0 }, cues, settings);
      expect(off).toEqual(plain);
    }
    track.mute = true; const muted = normalizeLoudness(structuredClone(source), -8, track, { project, startTick: 0 }, cues, setting);
    files.set('off.wav', plain.wav); files.set('muted.wav', muted.wav); observations.push(plain.loudness, plain.warnings, muted.loudness);
    expect(decodeWav(muted.wav).data.every(channel => channel.every(value => value === 0))).toBe(true);
    expect(muted.loudness.limiter).toMatchObject({ maximumDynamicGainReductionDb: 0, safetyAttenuationDb: 0, outputMinusTargetLufs: null });
  });
  it('retains measured report units and rejects inconsistent or invented success data', () => {
    const result = limit(pcm([sine(500, 2)])); ready(); expect(common!.MasterPeakLimiterReportSchema.parse(result.report)).toEqual(result.report);
    for (const changed of [
      { ...result.report, settings: { enabled: false } },
      { ...result.report, encodedOutputPeak: { ...result.report.encodedOutputPeak, amplitude: 2, dbtp: 20 * Math.log10(2) } },
      { ...result.report, inputPeak: { ...result.report.inputPeak, dbtp: null } },
      { ...result.report, lookahead: { ...result.report.lookahead, frames: 1 } },
      { ...result.report, safetyPasses: 2, verificationPasses: 1 },
      { ...result.report, outputMinusTargetLufs: 100 },
    ]) expect(common!.MasterPeakLimiterReportSchema.safeParse(changed).success).toBe(false);
    expect(result.report.encodedOutputPeak).toEqual(estimateTruePeak(result.actual));
  });
});
