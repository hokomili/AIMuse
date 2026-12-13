import { describe, expect, it } from 'vitest';
import type { ProjectSettings } from '@aimuse/core';
import * as model from '../../src/renderer/variant-dialog-model';

interface Fields { sampleRate: string; channelLayout: string; recordBitDepth: string; countInBars: string; metronomeEnabled: boolean; defaultCrossfadeTicks: string; masterLufsTarget: string }
const baseFields: Fields = { sampleRate: '48000', channelLayout: 'stereo', recordBitDepth: '24', countInBars: '2', metronomeEnabled: true, defaultCrossfadeTicks: '960', masterLufsTarget: '-14' };
const baseSettings: ProjectSettings = { sampleRate: 48000, channelLayout: 'stereo', ppq: 960, recordBitDepth: 24, countInBars: 2, metronomeEnabled: true, defaultCrossfadeTicks: 960, masterLufsTarget: -14 };
function parse(fields: Fields): ProjectSettings | undefined { const fn = (model as unknown as { variantSettingsDraftValues?: (fields: Fields) => ProjectSettings | undefined }).variantSettingsDraftValues; expect(fn).toBeTypeOf('function'); return fn!(fields); }
const valid: { patch: Partial<Fields>; expected: Partial<ProjectSettings> }[] = [
  { patch: {}, expected: {} },
  { patch: { sampleRate: '44100', channelLayout: 'mono', recordBitDepth: '24', countInBars: '0', metronomeEnabled: false, defaultCrossfadeTicks: '0', masterLufsTarget: '-36' }, expected: { sampleRate: 44100, channelLayout: 'mono', recordBitDepth: 24, countInBars: 0, metronomeEnabled: false, defaultCrossfadeTicks: 0, masterLufsTarget: -36 } },
  { patch: { sampleRate: '96000', channelLayout: 'stereo', recordBitDepth: '32', countInBars: '8', metronomeEnabled: true, defaultCrossfadeTicks: '15360', masterLufsTarget: '-5' }, expected: { sampleRate: 96000, channelLayout: 'stereo', recordBitDepth: 32, countInBars: 8, metronomeEnabled: true, defaultCrossfadeTicks: 15360, masterLufsTarget: -5 } },
  { patch: { masterLufsTarget: '-17.25' }, expected: { masterLufsTarget: -17.25 } },
  { patch: { masterLufsTarget: '-1.7e1' }, expected: { masterLufsTarget: -17 } },
  { patch: { countInBars: ' 4 ', defaultCrossfadeTicks: ' 1440 ', masterLufsTarget: ' -12 ' }, expected: { countInBars: 4, defaultCrossfadeTicks: 1440, masterLufsTarget: -12 } },
  { patch: { countInBars: '00', defaultCrossfadeTicks: '0001', metronomeEnabled: false }, expected: { countInBars: 0, defaultCrossfadeTicks: 1, metronomeEnabled: false } },
];
const invalid: Record<string, unknown>[] = [
  ...['', ' ', '-1', '9', '1.5', '1e0', '1x'].map(countInBars => ({ countInBars })),
  ...['', '-1', '15361', '0.5', '1e3', '9007199254740992'].map(defaultCrossfadeTicks => ({ defaultCrossfadeTicks })),
  ...['', '-36.1', '-4.9', 'NaN', 'Infinity', '1e999', '-12 LUFS'].map(masterLufsTarget => ({ masterLufsTarget })),
  { sampleRate: ' 48000' }, { channelLayout: 'surround' }, { recordBitDepth: '16' }, { metronomeEnabled: 'true' },
];
describe('explicit human variant project settings draft values', () => {
  it.each(valid)('admits supported explicit fields %j retaining all values and fixed timing resolution without mutation', ({ patch, expected }) => { const fields = { ...baseFields, ...patch }, saved = structuredClone(fields), result = parse(fields); expect(result).toEqual({ ...baseSettings, ...expected }); expect(Object.keys(result!).sort()).toEqual(Object.keys(baseSettings).sort()); expect(result!.ppq).toBe(960); expect(fields).toEqual(saved); });
  it.each(invalid)('refuses unsupported or blank field %j without clamping coercing or changing authored text', patch => { const fields = { ...baseFields, ...patch } as Fields, saved = structuredClone(fields); expect(parse(fields)).toBeUndefined(); expect(fields).toEqual(saved); });
});
