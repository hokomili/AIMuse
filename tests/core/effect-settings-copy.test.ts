import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { HUMAN_ACTOR, applyHistoryPatches, applyProjectTransaction, createProject, validateProjectIntegrity, validateTransaction, type AutomationLane, type BuiltinDeviceKind, type Device } from '@aimuse/core';
import { buildEffectSettingsCopy, effectSettingsCopyIssue } from '../../src/common/effect-settings-copy';
import { entity, makeBuiltinDevice, transaction } from '../../src/renderer/editor-helpers';

const run = process.env.AIMUSE_EFFECT_COPY_RUN_ROOT;
if (!run) throw new Error('Explicit owned effect-copy run root required.');
const root: string = run, files: { path: string; bytes: number; sha256: string }[] = [];
let details: Record<string, unknown> = {};
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
beforeAll(async () => { await mkdir(join(root, 'copy-profiles')); });
beforeEach(() => { details = {}; });
afterEach(async ({ task }) => {
  const path = join(root, 'copy-profiles', sha(task.name).slice(0, 24) + '.json'), bytes = Buffer.from(JSON.stringify({ name: task.name, ...details, qualification: 'Pure detached copy planning/actual Core and patch-history integration. No UI, Main, file/media or native behavior.' }, null, 2) + '\n');
  await writeFile(path, bytes, { flag: 'wx' }); files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
});
afterAll(async () => { await writeFile(join(root, 'effect-settings-copy-subjects.json'), JSON.stringify({ files, qualification: 'New focused planner/Core tests only; explicit owned observer files, no old suite.' }, null, 2) + '\n', { flag: 'wx' }); });

function fixture(kind: BuiltinDeviceKind = 'utility') {
  const initial = createProject('song'), trackId = initial.trackOrder[0], source = makeBuiltinDevice(trackId, kind), peer = makeBuiltinDevice(trackId, 'eq');
  const project = applyProjectTransaction(initial, transaction(initial, 'Seed effect chain', [source, peer].map(device => ({ kind: 'device.add', device })))).project;
  return { project, source: project.devices[source.id], peer: project.devices[peer.id], trackId };
}
const effects: BuiltinDeviceKind[] = ['utility', 'eq', 'compressor', 'gate', 'saturator', 'chorus', 'delay', 'reverb', 'limiter', 'analyzer'];
const metadata = ['id', 'revision', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'] as const;
function settings(device: Device) { const value = structuredClone(device) as unknown as Record<string, unknown>; for (const key of metadata) delete value[key]; return value; }
describe('same-project static built-in effect settings copy', () => {
  it.each(effects)('copies the complete %s descriptor into one new guarded same-chain addition', kind => {
    const h = fixture(kind), before = structuredClone(h.project), creation = entity('device'), creationBefore = structuredClone(creation);
    expect(effectSettingsCopyIssue(h.project, h.source.id)).toBeUndefined();
    const op = buildEffectSettingsCopy(h.project, h.source.id, creation);
    expect(op.kind).toBe('device.add'); expect(op.device.id).toBe(creation.id); expect(settings(op.device)).toEqual(settings(h.source)); expect(op.device.name).toBe(h.source.name);
    expect(op.index).toBe(1); expect(op.expectedDestinationOrder).toEqual([h.source.id, h.peer.id]); expect(op.expectedDestinationOrder).not.toBe(h.project.tracks[h.trackId].deviceIds);
    expect(op.expectedSourceDevice).toEqual({ deviceId: h.source.id, revision: h.source.revision, createdAt: h.source.createdAt });
    const result = applyProjectTransaction(h.project, validateTransaction(transaction(h.project, 'Explicit copy settings', [op])));
    expect(result.project.devices[h.source.id]).toEqual(h.source); expect(settings(result.project.devices[op.device.id])).toEqual(settings(h.source)); expect(h.project).toEqual(before); expect(creation).toEqual(creationBefore);
    expect(result.project.tracks[h.trackId].deviceIds).toEqual([h.source.id, op.device.id, h.peer.id]); validateProjectIntegrity(result.project);
    details = { kind, sourceBefore: sha(h.source), sourceAfter: sha(result.project.devices[h.source.id]), operation: result.transaction.operations[0], originalProjectUnchanged: sha(h.project) === sha(before) };
  });
  it('detaches the copied descriptor, parameters and captured chain from source and later proposal mutation', () => {
    const h = fixture(), before = structuredClone(h.project), op = buildEffectSettingsCopy(h.project, h.source.id, entity('device'));
    op.device.parameters.gain.value = -7; op.device.parameters.gain.name = 'Independent copied control'; op.device.bypassed = true; op.expectedDestinationOrder!.reverse();
    expect(h.project).toEqual(before); expect(h.source.parameters.gain.value).not.toBe(-7); expect(h.source.bypassed).toBe(false);
  });
  it('preserves exact authored name, bypass, preset metadata, bounds, defaults, units and automation opt-in flags', () => {
    const h = fixture(), current = structuredClone(h.project), source = current.devices[h.source.id];
    source.name = 'A'.repeat(500); source.bypassed = true; source.presetName = 'Observed preset'; Object.assign(source.parameters.gain, { min: -8, max: 2, value: -3, defaultValue: -1, unit: 'dB', automatable: false }); validateProjectIntegrity(current);
    const op = buildEffectSettingsCopy(current, source.id, entity('device')), result = applyProjectTransaction(current, validateTransaction(transaction(current, 'Copy authored static values', [op])));
    expect(settings(result.project.devices[op.device.id])).toEqual(settings(source)); expect(result.project.devices[source.id]).toEqual(source); expect(op.device.name.length).toBe(500);
  });
  it.each(['soundfont', 'sampler', 'drum-rack', 'subtractive-synth'] as const)('refuses the %s instrument without bypassing or replacing it', kind => {
    const h = fixture(), current = structuredClone(h.project), source = current.devices[h.source.id]; source.builtinKind = kind; const before = structuredClone(current);
    expect(effectSettingsCopyIssue(current, source.id)).toMatch(/built-in effects only/); expect(() => buildEffectSettingsCopy(current, source.id, entity('device'))).toThrow(/built-in effects only/); expect(current).toEqual(before);
    details = { qualification: 'Controlled instrument descriptor for planner eligibility, not a valid configured bank/render test.', inputUnchanged: true };
  });
  it.each(['vst3', 'clap', 'missing'] as const)('refuses format %s without host, state or file actions', format => {
    const h = fixture(), current = structuredClone(h.project); current.devices[h.source.id].format = format; const before = structuredClone(current);
    expect(() => buildEffectSettingsCopy(current, h.source.id, entity('device'))).toThrow(/built-in effects only/); expect(current).toEqual(before);
  });
  it.each(['degraded', 'latency', 'state'] as const)('refuses a controlled %s effect source without changing the original', issue => {
    const h = fixture(), current = structuredClone(h.project), source = current.devices[h.source.id];
    if (issue === 'degraded') source.degraded = true; else if (issue === 'latency') source.latencySamples = 1; else source.stateAssetId = 'asset_opaque_copy_fixture';
    const before = structuredClone(current); expect(() => buildEffectSettingsCopy(current, source.id, entity('device'))).toThrow(/without opaque state or nonzero latency/); expect(current).toEqual(before);
  });
  it.each(['source', 'peer'] as const)('refuses a new identity colliding with the %s device', target => {
    const h = fixture(), before = structuredClone(h.project); expect(() => buildEffectSettingsCopy(h.project, h.source.id, { ...entity('device'), id: h[target].id })).toThrow(/new unused device identity/); expect(h.project).toEqual(before);
  });
  it('refuses a missing source and a controlled duplicate source membership without repairing either', () => {
    const h = fixture(); expect(() => buildEffectSettingsCopy(h.project, 'device_missing_effect_copy', entity('device'))).toThrow(/source device is unavailable/);
    const current = structuredClone(h.project); current.tracks[h.trackId].deviceIds.push(h.source.id); const before = structuredClone(current);
    expect(() => buildEffectSettingsCopy(current, h.source.id, entity('device'))).toThrow(/exactly once/); expect(current).toEqual(before);
  });
  it('keeps source freshness after the detached operation is captured', () => {
    const h = fixture(), op = buildEffectSettingsCopy(h.project, h.source.id, entity('device'));
    const current = applyProjectTransaction(h.project, transaction(h.project, 'Later static source edit', [{ kind: 'device.parameter.set', deviceId: h.source.id, parameterId: 'gain', value: -5 }])).project, before = structuredClone(current);
    expect(() => applyProjectTransaction(current, validateTransaction(transaction(current, 'Stale copy proposal', [op])))).toThrow(/Source device changed/); expect(current).toEqual(before);
  });
  it('keeps original automation and sidechain routes without adding targets for the copied compressor', () => {
    const h = fixture('compressor'), point = { ...entity('point'), tick: 0, value: 0.5, curve: 'hold' as const };
    const lane: AutomationLane = { ...entity('lane'), trackId: h.trackId, target: { kind: 'device', deviceId: h.source.id, parameterId: 'threshold' }, points: { [point.id]: point }, pointOrder: [point.id], armed: false, visible: true };
    const route = { ...entity('sidechain'), sourceTrackId: h.project.trackOrder[1], destinationDeviceId: h.source.id, busIndex: 0, enabled: true };
    const current = applyProjectTransaction(h.project, transaction(h.project, 'Original source controls', [{ kind: 'automation.lane.add', lane }, { kind: 'sidechain.upsert', route }])).project;
    const op = buildEffectSettingsCopy(current, h.source.id, entity('device')), before = structuredClone(current), result = applyProjectTransaction(current, validateTransaction(transaction(current, 'Copy only static compressor settings', [op])));
    expect(result.project.automationLanes).toEqual(before.automationLanes); expect(result.project.sidechains).toEqual(before.sidechains); expect(result.project.devices[h.source.id]).toEqual(before.devices[h.source.id]);
    expect(result.project.tracks[h.trackId].automationLaneIds).toEqual(before.tracks[h.trackId].automationLaneIds); expect(settings(result.project.devices[op.device.id])).toEqual(settings(before.devices[h.source.id])); validateProjectIntegrity(result.project);
    details = { operationCount: 1, automationIdsRetained: Object.keys(result.project.automationLanes), sidechainIdsRetained: Object.keys(result.project.sidechains), copiedDeviceId: op.device.id };
  });
  it('uses ordinary atomic patch history and restores the same accepted copy after an unrelated original-parameter edit', () => {
    const h = fixture(), op = buildEffectSettingsCopy(h.project, h.source.id, entity('device')), before = structuredClone(h.project), accepted = applyProjectTransaction(h.project, validateTransaction(transaction(h.project, 'Copy effect settings', [op])));
    const undo = applyHistoryPatches(accepted.project, accepted.inversePatches, HUMAN_ACTOR, 'Undo settings copy', 'undo', accepted.patches);
    expect(undo.devices[op.device.id]).toBeUndefined(); expect(undo.devices[h.source.id]).toEqual(before.devices[h.source.id]); expect(undo.tracks[h.trackId].deviceIds).toEqual(before.tracks[h.trackId].deviceIds);
    const peer = applyProjectTransaction(undo, transaction(undo, 'Later independent original settings', [{ kind: 'device.parameter.set', deviceId: h.source.id, parameterId: 'gain', value: -6 }])).project;
    const redo = applyHistoryPatches(peer, accepted.patches, HUMAN_ACTOR, 'Redo settings copy', 'redo', accepted.inversePatches);
    expect(settings(redo.devices[op.device.id])).toEqual(settings(accepted.project.devices[op.device.id])); expect(redo.devices[op.device.id].createdAt).toBe(accepted.project.devices[op.device.id].createdAt); expect(redo.devices[h.source.id]).toEqual(peer.devices[h.source.id]); validateProjectIntegrity(redo);
    details = { acceptedCopyId: op.device.id, sameCopyOnRedo: true, originalPeerEditRetained: true, qualification: 'History restores the same previously accepted descriptor; it does not re-snapshot or re-run source guard as a new copy request.' };
  });
});
