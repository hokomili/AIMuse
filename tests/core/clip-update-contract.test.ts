import { describe, expect, it } from 'vitest';
import { projectOperationSchema, type ProjectOperation } from '@aimuse/core';

type ClipChanges = Extract<ProjectOperation, { kind: 'clip.update' }>['changes'];
const accepted: Array<[string, ClipChanges]> = [
  ['name', { name: 'Recorded clip' }],
  ['color', { color: '#22d3ee' }],
  ['startTick', { startTick: 0 }],
  ['durationTicks', { durationTicks: 1 }],
  ['muted', { muted: false }],
  ['gainDb', { gainDb: -3.123456789 }],
  ['fadeIn', { fadeIn: { durationTicks: 0, curve: 'linear' } }],
  ['fadeOut', { fadeOut: { durationTicks: 240, curve: 'equal-power' } }],
  ['loopEnabled', { loopEnabled: false }],
  ['loopLengthTicks', { loopLengthTicks: 960 }],
  ['sourceStartSample', { sourceStartSample: 0 }],
  ['sourceDurationSamples', { sourceDurationSamples: 1 }],
  ['transposeSemitones', { transposeSemitones: 1.23456789 }],
  ['stretchMode', { stretchMode: 'stretch' }],
  ['reverse', { reverse: false }],
  ['warpMarkers', { warpMarkers: [] }],
];
const rejected: Array<[string, ClipChanges]> = [
  // @ts-expect-error Identity changes are outside clip.update.
  ['id', { id: 'clip_replacement' }],
  // @ts-expect-error Kind changes are outside clip.update.
  ['kind', { kind: 'audio' }],
  // @ts-expect-error Track linkage uses an explicit move operation.
  ['trackId', { trackId: 'track_replacement' }],
  // @ts-expect-error Source asset identity is not a clip.update schema key.
  ['assetId', { assetId: 'asset_replacement' }],
  // @ts-expect-error Take-lane linkage is not a clip.update schema key.
  ['takeLaneId', { takeLaneId: 'take_replacement' }],
  // @ts-expect-error Creation time is outside clip.update.
  ['createdAt', { createdAt: '2026-01-01T00:00:00.000Z' }],
  // @ts-expect-error Creator attribution is outside clip.update.
  ['createdBy', { createdBy: 'replacement' }],
  // @ts-expect-error Revision is server owned.
  ['revision', { revision: 100 }],
  // @ts-expect-error Update time is server owned.
  ['updatedAt', { updatedAt: '2026-01-01T00:00:00.000Z' }],
  // @ts-expect-error Updater attribution is server owned.
  ['updatedBy', { updatedBy: 'replacement' }],
  // @ts-expect-error MIDI notes use explicit event operations.
  ['notes', { notes: {} }],
  // @ts-expect-error MIDI note order is not a clip.update key.
  ['noteOrder', { noteOrder: [] }],
  // @ts-expect-error MIDI controls use explicit event operations.
  ['controls', { controls: {} }],
  // @ts-expect-error MIDI control order is not a clip.update key.
  ['controlOrder', { controlOrder: [] }],
  // @ts-expect-error MIDI bends use explicit event operations.
  ['pitchBends', { pitchBends: {} }],
  // @ts-expect-error MIDI bend order is not a clip.update key.
  ['pitchBendOrder', { pitchBendOrder: [] }],
  // @ts-expect-error Arbitrary fields are outside the strict schema.
  ['custom', { custom: true }],
];

describe('clip.update declaration and unchanged strict schema share the field boundary', () => {
  it.each(accepted)('accepts the declared %s field without rewriting its value', (_field, changes) => {
    const operation: Extract<ProjectOperation, { kind: 'clip.update' }> = { kind: 'clip.update', clipId: 'clip_contract', changes };
    expect(projectOperationSchema('clip.update').parse(operation)).toEqual(operation);
  });
  it.each(rejected)('rejects protected or unsupported %s before any project effect', (_field, changes) => {
    expect(() => projectOperationSchema('clip.update').parse({ kind: 'clip.update', clipId: 'clip_contract', changes })).toThrow();
  });
});
