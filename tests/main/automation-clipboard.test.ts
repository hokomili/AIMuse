import { describe, expect, it } from 'vitest';
import { AUTOMATION_CLIPBOARD_MAX_TEXT, parseAutomationClipboard, serializeAutomationClipboard, validateAutomationClipboard } from '../../src/common/automation-clipboard';
import { createAutomationClipboardAccess } from '../../src/main/automation-clipboard';

const point = { tick: 0, value: 0.25, curve: 'bezier', tension: -0.5 };
const phrase = () => ({ format: 'aimuse-automation', version: 1, ppq: 960, parameter: 'gainDb', points: [{ ...point }, { tick: 960, value: 0.75, curve: 'hold' }] });

describe('bounded automation clipboard', () => {
  it('round-trips detached musical fields with optional tension and explicit parameter kind', () => {
    const original = phrase(); const text = serializeAutomationClipboard(original); const parsed = parseAutomationClipboard(text);
    expect(parsed).toEqual(original); parsed.points[0].value = 1; expect(original.points[0].value).toBe(0.25);
    expect(Object.keys(parsed).sort()).toEqual(['format', 'parameter', 'points', 'ppq', 'version']); expect(Object.keys(parsed.points[1]).sort()).toEqual(['curve', 'tick', 'value']);
    expect(parseAutomationClipboard(serializeAutomationClipboard({ ...original, parameter: 'pan' })).parameter).toBe('pan');
  });
  it.each([
    null, [], {}, { ...phrase(), version: 2 }, { ...phrase(), ppq: 480 }, { ...phrase(), format: 'aimuse-midi-notes' }, { ...phrase(), parameter: 'cutoff' },
    { ...phrase(), projectId: 'private' }, { ...phrase(), points: [] }, { ...phrase(), points: [null] }, { ...phrase(), points: Array.from({ length: 513 }, (_, tick) => ({ ...point, tick })) },
    { ...phrase(), points: [{ ...point, id: 'original' }] }, { ...phrase(), points: [{ ...point, createdBy: 'agent' }] }, { ...phrase(), points: [{ ...point, revision: 1 }] },
    { ...phrase(), points: [{ tick: 0, value: 0.5 }] }, { ...phrase(), points: [{ ...point, tick: 1 }] }, { ...phrase(), points: [point, point] },
  ])('rejects malformed headers, identity metadata, missing fields and invalid selection shape: %j', raw => { expect(() => validateAutomationClipboard(raw)).toThrow(); });
  it.each([{ tick: -1 }, { tick: 0.5 }, { tick: '0' }, { tick: Number.MAX_SAFE_INTEGER + 1 }, { value: NaN }, { value: Infinity }, { value: '0.5' }, { value: -0.1 }, { value: 1.01 }, { curve: 'step' }, { tension: undefined }, { tension: NaN }, { tension: -1.1 }, { tension: 1.1 }])('rejects invalid point data %j', changes => {
    expect(() => validateAutomationClipboard({ ...phrase(), points: [{ ...point, ...changes }] })).toThrow();
  });
  it('admits 512 distinct points, exact safe ticks and endpoint value/tension bounds', () => {
    const points = Array.from({ length: 512 }, (_, index) => ({ tick: index === 511 ? Number.MAX_SAFE_INTEGER : index, value: index % 2, curve: ['hold', 'linear', 'bezier'][index % 3], tension: index % 2 ? -1 : 1 }));
    const text = serializeAutomationClipboard({ ...phrase(), points }); expect(text.length).toBeLessThan(AUTOMATION_CLIPBOARD_MAX_TEXT); expect(parseAutomationClipboard(text).points).toEqual(points);
  });
  it('rejects foreign, absent, malformed and oversized text without disclosing its contents', () => {
    for (const value of [undefined, '', 'private clipboard text', '{', ' '.repeat(AUTOMATION_CLIPBOARD_MAX_TEXT + 1)]) {
      expect(() => parseAutomationClipboard(value)).toThrow(/AIMuse|too large/); expect(() => parseAutomationClipboard(value)).not.toThrow('private clipboard text');
    }
  });
  it('validates before writing and uses injected storage without changing it on reads or failed validation', () => {
    let text = 'existing text'; let writes = 0; const access = createAutomationClipboardAccess({ readText: () => text, writeText: value => { text = value; writes++; } });
    expect(() => access.write({ ...phrase(), points: [{ ...point, id: 'original' }] })).toThrow(); expect(writes).toBe(0); expect(text).toBe('existing text');
    access.write(phrase()); expect(writes).toBe(1); expect(access.read()).toEqual(phrase()); expect(writes).toBe(1);
    text = 'private clipboard text'; expect(() => access.read()).toThrow(/AIMuse/); expect(text).toBe('private clipboard text');
  });
  it('reports native read/write failures without returning native diagnostics', () => {
    const access = createAutomationClipboardAccess({ readText: () => { throw new Error('native secret'); }, writeText: () => { throw new Error('native secret'); } });
    expect(() => access.read()).toThrow('Cannot read the system clipboard'); expect(() => access.write(phrase())).toThrow('Cannot write to the system clipboard');
  });

  const devicePhrase = () => ({ ...phrase(), version: 2, parameter: { deviceKind: 'utility', parameterId: 'gain', min: -48, max: 24 } });
  it('round-trips device control metadata through injected clipboard storage with detached bounded fields', () => {
    const original = devicePhrase(); let text = ''; const access = createAutomationClipboardAccess({ readText: () => text, writeText: value => { text = value; } });
    access.write(original); const parsed = access.read(); expect(parsed).toEqual(original);
    if (parsed.version !== 2) throw Error('Expected device phrase'); parsed.parameter.min = -12; parsed.points[0].value = 1;
    expect(access.read()).toEqual(original); expect(original.parameter.min).toBe(-48);
    expect(parseAutomationClipboard(serializeAutomationClipboard({ ...original, parameter: { ...original.parameter, min: -0.1234567, max: -0.1234567 } }))).toMatchObject({ parameter: { min: -0.1234567, max: -0.1234567 } });
  });
  it.each([
    null, 'gain', {}, { deviceKind: 'utility', parameterId: 'gain' },
    { deviceKind: 'utility', parameterId: 'gain', min: -49, max: 24 },
    { deviceKind: 'utility', parameterId: 'gain', min: -48, max: 25 },
    { deviceKind: 'utility', parameterId: 'gain', min: 1, max: 0 },
    { deviceKind: 'utility', parameterId: 'gain', min: NaN, max: Infinity },
    { deviceKind: 'utility', parameterId: 'mix', min: 0, max: 1 },
    { deviceKind: 'constructor', parameterId: 'gain', min: 0, max: 1 },
    { deviceKind: 'utility', parameterId: '__proto__', min: 0, max: 1 },
    { deviceKind: 'utility', parameterId: 'gain', min: -48, max: 24, deviceId: 'private' },
    { deviceKind: 'utility', parameterId: 'gain', min: -48, max: 24, name: 'private' },
    { deviceKind: 'utility', parameterId: 'gain', min: '-48', max: 24 },
  ])('rejects unsafe device metadata before touching injected clipboard: %j', parameter => {
    let writes = 0; const access = createAutomationClipboardAccess({ readText: () => '', writeText: () => { writes++; } });
    expect(() => access.write({ ...devicePhrase(), parameter })).toThrow(); expect(writes).toBe(0);
  });
});
