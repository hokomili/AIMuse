import { expect, it } from 'vitest';
import { createProject, entityBase } from '@aimuse/core';
import {
  buildHumanVariantAutomationPointEditContext, buildHumanVariantDeviceBypassEditContext,
  HumanVariantAutomationPointEditContextSchema, HumanVariantDeviceBypassEditContextSchema,
} from '../../src/common/human-variants';
import { makeBuiltinDevice } from '../../src/renderer/editor-helpers';

// These are the admission rules shared by the device, sampler, drum and
// automation editors. Each widget still exercises its own disabled state.
it.each(['sampler', 'drum-rack'] as const)('requires complete recorded %s owners and device originals', kind => {
  const project = createProject('song', 'Originals'), owner = project.tracks[project.trackOrder[0]];
  const device = makeBuiltinDevice(owner.id, kind);
  device.parameters.gain = { id: 'gain', name: 'Gain', value: 0.5, defaultValue: 0.25, min: 0, max: 1, automatable: true };
  if (kind === 'sampler') device.sampler = { assetId: 'stored_sampler_base_reference', rootNote: 60 };
  else device.drumRack = { pads: [{ note: 36, assetId: 'stored_drum_pad_reference', gainDb: -6, tuneSemitones: 0.75 }] };
  project.devices[device.id] = device;
  owner.deviceIds.push(device.id);
  const schema = HumanVariantDeviceBypassEditContextSchema;
  const original = schema.parse(buildHumanVariantDeviceBypassEditContext(project));
  expect(schema.safeParse(undefined).success).toBe(false);
  for (const change of ['missing creator', 'parameter key mismatch', 'missing owner membership', 'missing pitch']) {
    const context = structuredClone(original);
    const captured = context.devices.find(row => row.id === device.id)!;
    if (change === 'missing creator') Reflect.deleteProperty(captured, 'createdBy');
    if (change === 'parameter key mismatch') captured.parameters.gain.id = 'other';
    if (change === 'missing owner membership') context.tracks.find(row => row.id === owner.id)!.deviceIds = [];
    if (change === 'missing pitch') {
      if (kind === 'sampler') Reflect.deleteProperty(captured.sampler!, 'rootNote');
      else Reflect.deleteProperty(captured.drumRack!.pads[0], 'note');
    }
    expect(schema.safeParse(context).success, change).toBe(false);
  }
});

it('requires complete automation point metadata, identities and order', () => {
  const project = createProject('song', 'Automation'), track = project.tracks[project.trackOrder[0]];
  const points = [120, 360, 720].map(tick => ({ ...entityBase('point'), tick, value: 0, curve: 'linear' as const }));
  const lane = {
    ...entityBase('lane'), trackId: track.id, target: { kind: 'track' as const, parameter: 'gainDb' as const },
    points: Object.fromEntries(points.map(point => [point.id, point])), pointOrder: points.map(point => point.id), armed: true, visible: true,
  };
  project.automationLanes[lane.id] = lane;
  track.automationLaneIds.push(lane.id);
  const schema = HumanVariantAutomationPointEditContextSchema;
  const original = schema.parse(buildHumanVariantAutomationPointEditContext(project));
  expect(schema.safeParse(undefined).success).toBe(false);
  for (const change of ['missing point creator', 'duplicate point', 'missing point order']) {
    const context = structuredClone(original), captured = context.lanes.find(row => row.id === lane.id)!;
    if (change === 'missing point creator') Reflect.deleteProperty(captured.points[1], 'createdBy');
    if (change === 'duplicate point') captured.points.push({ ...captured.points[1] });
    if (change === 'missing point order') captured.pointOrder.pop();
    expect(schema.safeParse(context).success, change).toBe(false);
  }
});
