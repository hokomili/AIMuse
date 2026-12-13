import { afterAll, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject, entityBase, ticksToSamples, validateProjectIntegrity, type AutomationLane, type MediaAsset } from '@aimuse/core';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';
import { renderAutomation } from '../../src/main/render-automation';
const PREFIX = 'reader-gain';
const output = process.env.AIMUSE_ZONE_GAIN_RUN_ROOT;
const declared: { title: string; profile?: string }[] = [], files: { path: string; bytes: number; sha256: string }[] = [];
let observations: unknown[] = [];
const observe = (value: unknown) => observations.push(structuredClone(value));
const encoded = (value: unknown) => JSON.stringify(value, (_key, item) => item === undefined ? { unset: true } : typeof item === 'number' && !Number.isFinite(item) ? { nonFinite: String(item) } : item, 2) + '\n';
function metadata(path: string) { const raw = readFileSync(path); return { path, bytes: raw.length, sha256: createHash('sha256').update(raw).digest('hex') }; }
function check(title: string, body: () => void) {
  const profile = output ? join(output, 'profiles', PREFIX + '-' + createHash('sha256').update(title).digest('hex').slice(0, 24) + '.json') : undefined;
  declared.push({ title, profile });
  it(title, () => {
    observations = []; let error: string | undefined;
    try { body(); } catch (cause) { error = String(cause); throw cause; }
    finally { if (profile) { mkdirSync(join(output!, 'profiles'), { recursive: true }); writeFileSync(profile, encoded({ title, observations, error, qualification: 'New scoped scalar-reader Source subjects only. Synthetic metadata assets never opened; no Main/native/browser/audio/acoustic/formal acceptance. Non-JSON scalars/own undefined use explicit marker encoding.' }), { flag: 'wx' }); files.push(metadata(profile)); } }
  });
}
afterAll(() => { if (output) writeFileSync(join(output, PREFIX + '-case-subjects.json'), encoded({ declared, files }), { flag: 'wx' }); });

function fixture() {
  const project = createProject('song', 'Zone gain readers'), track = project.tracks[project.trackOrder[0]], device = makeBuiltinDevice(track.id, 'sampler');
  const asset: MediaAsset = { ...entityBase('asset'), kind: 'audio', name: 'Metadata only.wav', mimeType: 'audio/wav', sha256: 'a'.repeat(64), byteLength: 100, storage: 'linked', externalPath: '/controlled/not-opened.wav' };
  project.assets[asset.id] = asset; project.devices[device.id] = device; track.deviceIds.push(device.id);
  device.sampler = { assetId: asset.id, rootNote: 60, keyZones: [
    { assetId: asset.id, rootNote: 60, lowerKey: 60, upperKey: 60, gainDb: -6, automation: { id: 'zone_a', gain: true } },
    { assetId: asset.id, rootNote: 61, lowerKey: 61, upperKey: 61, gainDb: 3, automation: { id: 'zone_b', gain: true } },
  ] };
  validateProjectIntegrity(project); observe({ initial: project }); return { project, track, device };
}
function lane(h: ReturnType<typeof fixture>, zoneId: string | null, values: [number, number, ('hold' | 'linear' | 'bezier')?, number?][]) {
  const points = values.map(([tick, value, curve, tension]) => ({ ...entityBase('point'), tick, value, curve: curve ?? 'hold', ...(tension === undefined ? {} : { tension }) }));
  const result: AutomationLane = { ...entityBase('lane'), trackId: h.track.id, target: { kind: 'device', deviceId: h.device.id, parameterId: 'gain', ...(zoneId === null ? {} : { samplerZoneId: zoneId }) }, points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: false, visible: false };
  h.project.automationLanes[result.id] = result; h.track.automationLaneIds.push(result.id); validateProjectIntegrity(h.project); return result;
}
function context(h: ReturnType<typeof fixture>) {
  const before = structuredClone(h.project);
  try { const result = renderAutomation(h.project, h.project.tracks[h.track.id]).devices.get(h.device.id); observe({ currentInput: h.project }); return result; }
  finally { expect(h.project).toEqual(before); }
}
function value(h: ReturnType<typeof fixture>, target: NonNullable<ReturnType<typeof context>>, zoneId: string, tick: number) {
  const frame = ticksToSamples(h.project, tick); return target.zoneGains!.get(zoneId)!(frame, target.tickAt(frame));
}

check("zone gain maps normalized endpoints and midpoint to the fixed native range", () => {
  const h = fixture(); lane(h, 'zone_a', [[0, 0], [10, 0.5], [20, 1]]); const c = context(h)!; const samples = [0, 10, 20].map(tick => value(h, c, 'zone_a', tick)); expect(samples).toEqual([-48, -18, 12]); expect(c.readers.gain).toBeUndefined(); observe({ samples });
});

check("two stable zone readers coexist with independently narrowed global gain", () => {
  const h = fixture(); Object.assign(h.device.parameters.gain, { min: -12, max: 0, value: -3 }); lane(h, 'zone_a', [[0, 0.5]]); lane(h, 'zone_b', [[0, 1]]); lane(h, null, [[0, 0.5]]);
  const c = context(h)!; expect(c.zoneGains!.size).toBe(2); const samples = [value(h, c, 'zone_a', 0), value(h, c, 'zone_b', 0), c.readers.gain!(0, 0)]; expect(samples).toEqual([-18, 12, -6]); observe({ samples });
});

check("zone reader returns undefined before its first point and holds its final value", () => {
  const h = fixture(); lane(h, 'zone_a', [[8, 0.5]]); const c = context(h)!; const samples = [0, 4, 8, 100].map(tick => value(h, c, 'zone_a', tick)); expect(samples).toEqual([undefined, undefined, -18, -18]); observe({ samples });
});

check("equal-tick pointOrder precedence and backward traversal remain local to the zone reader", () => {
  const h = fixture(); lane(h, 'zone_a', [[0, 0], [10, 0.5], [10, 1]]); const c = context(h)!; const samples = [10, 0, 10].map(tick => value(h, c, 'zone_a', tick)); expect(samples).toEqual([12, -48, 12]); observe({ samples });
});

check("zone hold curve uses bounded musical interpolation", () => {
  const h = fixture(); lane(h, 'zone_a', [[10, 0, 'hold'], [20, 1]]); const c = context(h)!, midpoint = value(h, c, 'zone_a', 15); expect(midpoint).toBe(-48); observe({ midpoint });
});

check("zone linear curve uses bounded musical interpolation", () => {
  const h = fixture(); lane(h, 'zone_a', [[10, 0, 'linear'], [20, 1]]); const c = context(h)!, midpoint = value(h, c, 'zone_a', 15); expect(midpoint).toBe(-18); observe({ midpoint });
});

check("zone bezier curve tension 1 uses bounded musical interpolation", () => {
  const h = fixture(); lane(h, 'zone_a', [[10, 0, 'bezier', 1], [20, 1]]); const c = context(h)!, midpoint = value(h, c, 'zone_a', 15); expect(midpoint).toBe(-3); observe({ midpoint });
});

check("zone bezier curve tension -1 uses bounded musical interpolation", () => {
  const h = fixture(); lane(h, 'zone_a', [[10, 0, 'bezier', -1], [20, 1]]); const c = context(h)!, midpoint = value(h, c, 'zone_a', 15); expect(midpoint).toBe(-33); observe({ midpoint });
});

check("zone interpolation follows fractional musical ticks through a linear tempo ramp", () => {
  const h = fixture(), first = h.project.tempoEvents[h.project.tempoOrder[0]]; first.curve = 'linear'; const last = { ...entityBase('tempo'), tick: 960, bpm: 240, curve: 'step' as const }; h.project.tempoEvents[last.id] = last; h.project.tempoOrder.push(last.id); lane(h, 'zone_a', [[0, 0, 'linear'], [960, 1]]);
  const c = context(h)!, frame = Math.floor(ticksToSamples(h.project, 960) * 0.5), tick = c.tickAt(frame), actual = c.zoneGains!.get('zone_a')!(frame, tick); expect(actual).toBeCloseTo(-48 + tick / 960 * 60, 12); expect(tick).not.toBeCloseTo(480, 0); observe({ frame, tick, actual });
});

check("duplicate active populated zone gain refuses without choosing a lane", () => {
  const h = fixture(); lane(h, 'zone_a', [[0, 0.25]]); lane(h, 'zone_a', [[0, 0.75]]); expect(() => context(h)).toThrow(/multiple populated lanes.*zone_a gain/);
});

check("bypassed and empty duplicates do not occupy the active zone identity", () => {
  const h = fixture(); lane(h, 'zone_a', [[0, 0.5]]); const bypassed = lane(h, 'zone_a', [[0, 1]]); bypassed.bypassed = true; const empty = lane(h, 'zone_a', []); expect(empty.pointOrder).toEqual([]); const c = context(h)!; expect(c.zoneGains!.size).toBe(1); expect(value(h, c, 'zone_a', 0)).toBe(-18);
});

check("raw scoped renderer refuses missing identity before installing a shared reader", () => {
  const h = fixture(), l = lane(h, 'zone_a', [[0, 0.5]]); Object.assign(l.target, { samplerZoneId: 'zone_missing' }); observe({ controlledInvalidInput: 'missing identity', target: l.target }); expect(() => context(h)).toThrow(/Sampler zone automation/);
});

check("raw scoped renderer refuses omitted opt-in before installing a shared reader", () => {
  const h = fixture(), l = lane(h, 'zone_a', [[0, 0.5]]); delete h.device.sampler!.keyZones![0].automation; observe({ controlledInvalidInput: 'omitted opt-in', target: l.target }); expect(() => context(h)).toThrow(/Sampler zone automation/);
});

check("raw scoped renderer refuses wrong parameter before installing a shared reader", () => {
  const h = fixture(), l = lane(h, 'zone_a', [[0, 0.5]]); Object.assign(l.target, { parameterId: 'attack' }); observe({ controlledInvalidInput: 'wrong parameter', target: l.target }); expect(() => context(h)).toThrow(/Sampler zone automation/);
});

check("scoped gain refuses degraded insert without assuming an audible implementation", () => {
  const h = fixture(); lane(h, 'zone_a', [[0, 0.5]]); h.device.degraded = true; observe({ controlledDescriptorSubstitution: 'degraded insert' }); expect(() => context(h)).toThrow(/available builtin Sampler/);
});

check("scoped gain refuses reported latency without assuming an audible implementation", () => {
  const h = fixture(); lane(h, 'zone_a', [[0, 0.5]]); h.device.latencySamples = 1; observe({ controlledDescriptorSubstitution: 'reported latency' }); expect(() => context(h)).toThrow(/available builtin Sampler/);
});

check("scoped gain refuses opaque state without assuming an audible implementation", () => {
  const h = fixture(); lane(h, 'zone_a', [[0, 0.5]]); h.device.stateAssetId = 'asset_opaque'; observe({ controlledDescriptorSubstitution: 'opaque state' }); expect(() => context(h)).toThrow(/available builtin Sampler/);
});

check("malformed scoped point order refuses through the ordinary reader admission", () => {
  const h = fixture(), l = lane(h, 'zone_a', [[0, 0.5]]); l.pointOrder = []; observe({ controlledInvalidOrder: true }); expect(() => context(h)).toThrow(/invalid point order/);
});
