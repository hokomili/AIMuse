import { describe, expect, it } from 'vitest';
import { applyProjectTransaction, createProject, validateTransaction } from '@aimuse/core';
import { makeBuiltinDevice, makeTrackAutomation, transaction } from '../../src/renderer/editor-helpers';
import { automationNativeValue, automationDisplayValue, automationNormalizedValue, automationParameter, guardAutomationDevice, makeDeviceAutomation, deviceAutomationTargets } from '../../src/renderer/automation-parameter';
import { captureAutomationScale, scaleAutomationPoints } from '../../src/renderer/automation-scaling';
import { renderAutomation } from '../../src/main/render-automation';

function fixture() {
  const empty = createProject('song', 'Utility editor'); const trackId = empty.trackOrder[0];
  const device = makeBuiltinDevice(trackId, 'utility');
  const project = structuredClone(applyProjectTransaction(empty, transaction(empty, 'Add Utility', [{ kind: 'device.add', device }])).project);
  const target = { kind: 'device' as const, deviceId: device.id, parameterId: 'gain' };
  return { project, trackId, device: project.devices[device.id], target };
}

describe('Device automation authoring', () => {
  it('admits Reverb Size, seconds and Mix with Decay scaling and fixed Size', () => {
    const { project, trackId } = fixture(); const device = makeBuiltinDevice(trackId, 'reverb'); project.devices[device.id] = device; project.tracks[trackId].deviceIds.push(device.id);
    const target = { kind: 'device' as const, deviceId: device.id, parameterId: 'decay' }; const decay = automationParameter(project, trackId, target)!;
    expect(decay).toMatchObject({ min: 0.1, max: 20, step: 0.01, unit: 's', current: 2.2 }); expect(automationParameter(project, trackId, { ...target, parameterId: 'size' })).toMatchObject({ min: 0, max: 1, step: 0.01, unit: 'Size' }); expect(automationParameter(project, trackId, { ...target, parameterId: 'mix' })).toMatchObject({ min: 0, max: 1, step: 0.01, unit: 'Mix' });
    const lane = makeDeviceAutomation(project, trackId, target); const source = captureAutomationScale(lane, lane.pointOrder, decay); const scaled = scaleAutomationPoints(source, { startTick: '0', timeScale: '1', valueScale: '2', valueCenter: '0.1' }); expect(automationNativeValue(decay, scaled.points[0].value)).toBeCloseTo(4.3, 14);
    Object.assign(device.parameters.size, { min: 0.234567, max: 0.234567, value: 0.234567 }); expect(automationDisplayValue(automationParameter(project, trackId, { ...target, parameterId: 'size' })!, 0.9)).toBe(0.234567);
    device.parameters.decay.max = 21; expect(automationParameter(project, trackId, target)).toBeUndefined(); device.parameters.size.min = -1; expect(automationParameter(project, trackId, { ...target, parameterId: 'size' })).toBeUndefined();
  });
  it('admits Chorus Hz, Depth and Mix with native scaling and fixed Rate', () => {
    const { project, trackId } = fixture(); const device = makeBuiltinDevice(trackId, 'chorus'); project.devices[device.id] = device; project.tracks[trackId].deviceIds.push(device.id);
    const target = { kind: 'device' as const, deviceId: device.id, parameterId: 'rate' }; const rate = automationParameter(project, trackId, target)!;
    expect(rate).toMatchObject({ min: 0.01, max: 10, step: 0.01, unit: 'Hz', current: 0.8 }); expect(automationParameter(project, trackId, { ...target, parameterId: 'depth' })).toMatchObject({ min: 0, max: 1, step: 0.01, unit: 'Depth' }); expect(automationParameter(project, trackId, { ...target, parameterId: 'mix' })).toMatchObject({ min: 0, max: 1, step: 0.01, unit: 'Mix' });
    const lane = makeDeviceAutomation(project, trackId, target); const source = captureAutomationScale(lane, lane.pointOrder, rate); const scaled = scaleAutomationPoints(source, { startTick: '0', timeScale: '1', valueScale: '2', valueCenter: '0.01' }); expect(automationNativeValue(rate, scaled.points[0].value)).toBeCloseTo(1.59, 14);
    Object.assign(device.parameters.rate, { min: 7.1234, max: 7.1234, value: 7.1234 }); expect(automationDisplayValue(automationParameter(project, trackId, target)!, 0.9)).toBe(7.1234);
    device.parameters.depth.max = 2; expect(automationParameter(project, trackId, { ...target, parameterId: 'depth' })).toBeUndefined(); device.parameters.rate.min = 0; expect(automationParameter(project, trackId, target)).toBeUndefined();
  });
  it('admits Delay seconds, bounded Feedback and Mix with native scaling and fixed ranges', () => {
    const { project, trackId } = fixture(); const device = makeBuiltinDevice(trackId, 'delay'); project.devices[device.id] = device; project.tracks[trackId].deviceIds.push(device.id);
    const target = { kind: 'device' as const, deviceId: device.id, parameterId: 'time' }; const time = automationParameter(project, trackId, target)!;
    expect(time).toMatchObject({ min: 0.001, max: 2, step: 0.001, unit: 's', current: 0.25 }); expect(automationParameter(project, trackId, { ...target, parameterId: 'feedback' })).toMatchObject({ min: 0, max: 0.98, step: 0.01, unit: 'Feedback' }); expect(automationParameter(project, trackId, { ...target, parameterId: 'mix' })).toMatchObject({ min: 0, max: 1, step: 0.01, unit: 'Mix' });
    const lane = makeDeviceAutomation(project, trackId, target); const source = captureAutomationScale(lane, lane.pointOrder, time); const scaled = scaleAutomationPoints(source, { startTick: '0', timeScale: '1', valueScale: '2', valueCenter: '0.001' }); expect(automationNativeValue(time, scaled.points[0].value)).toBeCloseTo(0.499, 14);
    Object.assign(device.parameters.time, { min: 0.1234567, max: 0.1234567, value: 0.1234567 }); expect(automationDisplayValue(automationParameter(project, trackId, target)!, 0.9)).toBe(0.1234567);
    device.parameters.feedback.max = 1; expect(automationParameter(project, trackId, { ...target, parameterId: 'feedback' })).toBeUndefined(); device.parameters.time.min = 0; expect(automationParameter(project, trackId, target)).toBeUndefined();
  });
  it('admits all Compressor controls with independent native ranges and submillisecond attack display', () => {
    const { project, trackId } = fixture(); const device = makeBuiltinDevice(trackId, 'compressor'); project.devices[device.id] = device; project.tracks[trackId].deviceIds.push(device.id);
    const target = { kind: 'device' as const, deviceId: device.id, parameterId: 'attack' }; const attack = automationParameter(project, trackId, target)!;
    expect(attack).toMatchObject({ min: 0.0001, max: 1, step: 0.0001, unit: 's', current: 0.01 }); expect(automationDisplayValue(attack, 0)).toBe(0.0001); expect(automationDisplayValue(attack, automationNormalizedValue(attack, 0.0002))).toBe(0.0002);
    expect(automationParameter(project, trackId, { ...target, parameterId: 'threshold' })).toMatchObject({ min: -60, max: 0, unit: 'dBFS' }); expect(automationParameter(project, trackId, { ...target, parameterId: 'ratio' })).toMatchObject({ min: 1, max: 20, unit: 'Ratio', step: 0.1 }); expect(automationParameter(project, trackId, { ...target, parameterId: 'release' })).toMatchObject({ min: 0.01, max: 3, unit: 's' });
    Object.assign(device.parameters.attack, { min: 0.00015, max: 0.00015, value: 0.00015, defaultValue: 0.00015 }); const fixed = automationParameter(project, trackId, target)!; expect(automationDisplayValue(fixed, 0.9)).toBe(0.00015); const lane = makeDeviceAutomation(project, trackId, target); expect(lane.points[lane.pointOrder[0]].value).toBe(0);
    device.parameters.threshold.min = -80; expect(automationParameter(project, trackId, { ...target, parameterId: 'threshold' })).toBeUndefined(); device.parameters.attack.max = 2; expect(automationParameter(project, trackId, target)).toBeUndefined();
  });
  it('uses Gate dBFS/seconds with its own two-second release bound', () => {
    const { project, trackId } = fixture(); const device = makeBuiltinDevice(trackId, 'gate'); project.devices[device.id] = device; project.tracks[trackId].deviceIds.push(device.id);
    const target = { kind: 'device' as const, deviceId: device.id, parameterId: 'threshold' }; expect(automationParameter(project, trackId, target)).toMatchObject({ unit: 'dBFS', step: 0.1, min: -80, max: 0, current: -42 });
    const releaseTarget = { ...target, parameterId: 'release' }; const parameter = automationParameter(project, trackId, releaseTarget)!; expect(parameter).toMatchObject({ unit: 's', step: 0.001, min: 0.001, max: 2, current: 0.1 });
    const lane = makeDeviceAutomation(project, trackId, releaseTarget); expect(automationNativeValue(parameter, lane.points[lane.pointOrder[0]].value)).toBeCloseTo(0.1, 14);
    const source = captureAutomationScale(lane, lane.pointOrder, parameter); const scaled = scaleAutomationPoints(source, { startTick: '0', timeScale: '1', valueScale: '15', valueCenter: '0.001' }); expect(automationNativeValue(parameter, scaled.points[0].value)).toBeCloseTo(1.486, 14);
    Object.assign(device.parameters.release, { min: 1.5, max: 1.5, value: 1.5, defaultValue: 1.5 }); expect(automationNativeValue(automationParameter(project, trackId, releaseTarget)!, 0.4)).toBe(1.5);
    device.builtinKind = 'limiter'; expect(automationParameter(project, trackId, releaseTarget)).toBeUndefined(); expect(automationParameter(project, trackId, target)).toBeUndefined();
  });
  it('uses dBFS ceilings and seconds for Limiter creation and native scaling', () => {
    const { project, trackId } = fixture(); const device = makeBuiltinDevice(trackId, 'limiter'); project.devices[device.id] = device; project.tracks[trackId].deviceIds.push(device.id);
    const target = { kind: 'device' as const, deviceId: device.id, parameterId: 'ceiling' }; expect(automationParameter(project, trackId, target)).toMatchObject({ unit: 'dBFS', step: 0.1, min: -12, max: 0, current: -1 });
    const releaseTarget = { ...target, parameterId: 'release' }; const parameter = automationParameter(project, trackId, releaseTarget)!; expect(parameter).toMatchObject({ unit: 's', step: 0.001, min: 0.001, max: 1, current: 0.08 });
    const lane = makeDeviceAutomation(project, trackId, releaseTarget); expect(automationNativeValue(parameter, lane.points[lane.pointOrder[0]].value)).toBeCloseTo(0.08, 14);
    const source = captureAutomationScale(lane, lane.pointOrder, parameter); const scaled = scaleAutomationPoints(source, { startTick: '0', timeScale: '1', valueScale: '2', valueCenter: '0.001' }); expect(automationNativeValue(parameter, scaled.points[0].value)).toBeCloseTo(0.159, 14);
    Object.assign(device.parameters.release, { min: 0.02, max: 0.2 }); expect(automationNormalizedValue(automationParameter(project, trackId, releaseTarget)!, 0.11)).toBeCloseTo(0.5, 14);
    Object.assign(device.parameters.release, { min: 0.08, max: 0.08 }); expect(automationNativeValue(automationParameter(project, trackId, releaseTarget)!, 0.7)).toBe(0.08);
    expect(automationParameter(project, trackId, { ...target, parameterId: 'drive' })).toBeUndefined();
  });
  it('uses dB drive and fractional Mix units for Saturator lane creation and scaling', () => {
    const { project, trackId } = fixture(); const device = makeBuiltinDevice(trackId, 'saturator'); project.devices[device.id] = device; project.tracks[trackId].deviceIds.push(device.id);
    const driveTarget = { kind: 'device' as const, deviceId: device.id, parameterId: 'drive' }; const mixTarget = { ...driveTarget, parameterId: 'mix' };
    expect(automationParameter(project, trackId, driveTarget)).toMatchObject({ unit: 'dB', step: 0.1, min: 0, max: 36, current: 3 });
    const parameter = automationParameter(project, trackId, mixTarget)!; expect(parameter).toMatchObject({ unit: 'Mix', step: 0.01, min: 0, max: 1, current: 1 });
    const lane = makeDeviceAutomation(project, trackId, mixTarget); expect(lane.points[lane.pointOrder[0]].value).toBe(1);
    const source = captureAutomationScale(lane, lane.pointOrder, parameter); expect(scaleAutomationPoints(source, { startTick: '0', timeScale: '1', valueScale: '0.5', valueCenter: '0' }).points[0].value).toBe(0.5);
    Object.assign(device.parameters.mix, { min: 0.25, max: 0.75, value: 0.5, defaultValue: 0.5 }); const narrowed = makeDeviceAutomation(project, trackId, mixTarget); expect(narrowed.points[narrowed.pointOrder[0]].value).toBe(0.5);
    Object.assign(device.parameters.mix, { min: 0.5, max: 0.5 }); const fixed = automationParameter(project, trackId, mixTarget)!; expect(automationNativeValue(fixed, 0.1)).toBe(0.5);
  });
  it('offers all EQ gains with native dB ranges without accepting Utility parameter IDs on EQ', () => {
    const { project, trackId, device } = fixture(); const eq = makeBuiltinDevice(trackId, 'eq'); project.devices[eq.id] = eq; project.tracks[trackId].deviceIds.push(eq.id);
    const choices = deviceAutomationTargets(project, trackId); expect(choices.map(choice => choice.parameter.label)).toEqual(['Utility 1 · Gain', 'Utility 1 · Width', 'Three-band EQ 2 · Low', 'Three-band EQ 2 · Mid', 'Three-band EQ 2 · High']);
    for (const parameterId of ['lowGain', 'midGain', 'highGain']) {
      const target = { kind: 'device' as const, deviceId: eq.id, parameterId }; const parameter = automationParameter(project, trackId, target)!;
      expect(parameter).toMatchObject({ min: -18, max: 18, unit: 'dB', step: 0.1 }); const lane = makeDeviceAutomation(project, trackId, target); expect(lane.points[lane.pointOrder[0]].value).toBe(0.5);
      eq.parameters[parameterId].max = 19; expect(automationParameter(project, trackId, target)).toBeUndefined(); eq.parameters[parameterId].max = 18;
      eq.parameters[parameterId].min = -19; expect(automationParameter(project, trackId, target)).toBeUndefined(); eq.parameters[parameterId].min = -18;
      eq.parameters[parameterId].automatable = false; expect(automationParameter(project, trackId, target)).toBeUndefined(); eq.parameters[parameterId].automatable = true;
      expect(automationParameter(project, trackId, { ...target, deviceId: device.id })).toBeUndefined();
    }
    expect(automationParameter(project, trackId, { kind: 'device', deviceId: eq.id, parameterId: 'gain' })).toBeUndefined();
  });
  it('uses distinct insert identities and retains track ranges', () => {
    const { project, trackId, device, target } = fixture();
    const second = { ...structuredClone(device), id: 'second_utility' }; project.devices[second.id] = second; project.tracks[trackId].deviceIds.push(second.id);
    const options = deviceAutomationTargets(project, trackId);
    expect(options.map(option => option.parameter.label)).toEqual(['Utility 1 · Gain', 'Utility 1 · Width', 'Utility 2 · Gain', 'Utility 2 · Width']);
    expect(new Set(options.map(option => option.parameter.key)).size).toBe(4);
    expect(automationParameter(project, trackId, target)).toMatchObject({ min: -48, max: 24, current: 0, unit: 'dB', deviceRevision: 0 });
    expect(automationParameter(project, trackId, { kind: 'track', parameter: 'gainDb' })).toMatchObject({ min: -60, max: 12, unit: 'dB' });
    expect(automationParameter(project, trackId, { kind: 'track', parameter: 'pan' })).toMatchObject({ min: -1, max: 1, unit: 'Pan' });
  });
  it('creates current native values through guarded canonical edits and renders the same range', () => {
    const { project, trackId, device, target } = fixture(); Object.assign(device.parameters.gain, { min: -12, max: 6, value: -3 });
    const parameter = automationParameter(project, trackId, target)!; const lane = makeDeviceAutomation(project, trackId, target);
    const edit = guardAutomationDevice(transaction(project, 'Add lane', [{ kind: 'automation.lane.add', lane }]), parameter);
    const result = applyProjectTransaction(project, validateTransaction(edit));
    expect(result.project.devices[device.id]).toEqual(device); expect(lane.points[lane.pointOrder[0]].value).toBe(0.5);
    expect(renderAutomation(result.project, result.project.tracks[trackId]).devices.get(device.id)!.readers.gain!(0, 0)).toBe(-3);
    expect(automationNativeValue(parameter, 0.5)).toBe(-3); expect(automationNormalizedValue(parameter, -3)).toBe(0.5);
    const point = { ...lane.points[lane.pointOrder[0]], value: 1 };
    const update = guardAutomationDevice(transaction(result.project, 'Edit', [{ kind: 'automation.point.upsert', laneId: lane.id, point, expectedRevision: 0 }]), parameter);
    const current = applyProjectTransaction(result.project, validateTransaction(update)).project;
    expect(renderAutomation(current, current.tracks[trackId]).devices.get(device.id)!.readers.gain!(0, 0)).toBe(6);
    const stale = structuredClone(current); stale.devices[device.id].revision++;
    expect(() => applyProjectTransaction(stale, guardAutomationDevice(transaction(stale, 'Delete', [{ kind: 'automation.point.delete', laneId: lane.id, pointId: point.id, expectedRevision: 1 }]), parameter))).toThrow();
  });
  it('changes context identity with descriptors and revisions, and allows bypassed authoring', () => {
    const { project, trackId, device, target } = fixture(); const original = automationParameter(project, trackId, target)!;
    device.parameters.gain.max = 12; expect(automationParameter(project, trackId, target)!.key).not.toBe(original.key);
    device.parameters.gain.max = 24; device.revision++; expect(automationParameter(project, trackId, target)!.key).not.toBe(original.key);
    device.bypassed = true; expect(automationParameter(project, trackId, target)!.deviceBypassed).toBe(true); expect(deviceAutomationTargets(project, trackId)).toHaveLength(2);
  });
  it('excludes unsupported, malformed, removed and foreign targets', () => {
    const { project, trackId, device, target } = fixture();
    for (const changes of [{ automatable: false }, { min: -49 }, { max: 25 }, { min: 1, max: 0 }, { value: NaN }, { id: 'wrong' }]) {
      const changed = structuredClone(project); Object.assign(changed.devices[device.id].parameters.gain, changes);
      expect(automationParameter(changed, trackId, target)).toBeUndefined(); expect(() => makeDeviceAutomation(changed, trackId, target)).toThrow(/unavailable/);
    }
    expect(automationParameter(project, trackId, { ...target, parameterId: 'mix' })).toBeUndefined();
    device.builtinKind = 'delay'; expect(deviceAutomationTargets(project, trackId)).toEqual([]); device.builtinKind = 'utility';
    device.trackId = 'foreign'; expect(automationParameter(project, trackId, target)).toBeUndefined(); device.trackId = trackId;
    project.tracks[trackId].deviceIds = []; expect(automationParameter(project, trackId, target)).toBeUndefined();
  });
  it('scales within a detached native range and rejects out-of-range results', () => {
    const { project, trackId, device, target } = fixture(); Object.assign(device.parameters.gain, { min: -12, max: 6, value: -6 });
    const parameter = automationParameter(project, trackId, target)!; const lane = makeDeviceAutomation(project, trackId, target);
    const source = captureAutomationScale(lane, lane.pointOrder, parameter); parameter.min = -48;
    const draft = { startTick: '960', timeScale: '1', valueScale: '0.5', valueCenter: '0' };
    expect(scaleAutomationPoints(source, draft).points[0]).toMatchObject({ tick: 960, value: 0.5 });
    expect(() => scaleAutomationPoints(source, { ...draft, valueScale: '3' })).toThrow(/Scaled values/);
    expect(() => scaleAutomationPoints(source, { ...draft, valueCenter: '7' })).toThrow(/center/);
  });
  it('keeps fixed native values unchanged while allowing time edits', () => {
    const { project, trackId, device, target } = fixture(); Object.assign(device.parameters.gain, { min: -3, max: -3, value: -3, defaultValue: -3 });
    const parameter = automationParameter(project, trackId, target)!; const lane = makeDeviceAutomation(project, trackId, target);
    expect(lane.points[lane.pointOrder[0]].value).toBe(0); lane.points[lane.pointOrder[0]].value = 0.75;
    const source = captureAutomationScale(lane, lane.pointOrder, parameter);
    expect(automationNativeValue(parameter, 0.75)).toBe(-3);
    expect(scaleAutomationPoints(source, { startTick: '960', timeScale: '2', valueScale: '-2', valueCenter: '-3' }).points[0]).toMatchObject({ tick: 960, value: 0.75 });
    expect(scaleAutomationPoints(source, { startTick: '0', timeScale: '2', valueScale: '0', valueCenter: '-3' }).operations).toEqual([]);
  });
  it('leaves track transactions unchanged', () => {
    const { project, trackId } = fixture(); const lane = makeTrackAutomation(project, trackId, 'pan'); const edit = transaction(project, 'Pan', [{ kind: 'automation.lane.add', lane }]);
    expect(guardAutomationDevice(edit, automationParameter(project, trackId, lane.target)!)).toBe(edit);
  });
});
