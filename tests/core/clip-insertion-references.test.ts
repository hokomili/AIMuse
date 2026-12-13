import { describe, expect, it } from 'vitest';
import { applyHistoryPatches, applyProjectTransaction, createProject, createTrack, entityBase, HUMAN_ACTOR, ProjectTransactionSchema, type Actor, type AudioClip, type MediaAsset } from '@aimuse/core';
import { makeMidiClip, transaction } from '../../src/renderer/editor-helpers';

function fixture() {
  const project = createProject('song'); const audioTrack = createTrack('audio', 'Paste audio', '#abc'); project.tracks[audioTrack.id] = audioTrack; project.trackOrder.push(audioTrack.id);
  const asset: MediaAsset = { ...entityBase('asset', HUMAN_ACTOR), kind: 'audio', name: 'Paste source.wav', mimeType: 'audio/wav', sha256: 'c'.repeat(64), byteLength: 172, storage: 'embedded', sampleRate: 48000, channels: 1, durationSamples: 64, source: 'import' }; project.assets[asset.id] = asset;
  const midi = makeMidiClip(project.trackOrder[0], 240); midi.durationTicks = 960;
  const audio: AudioClip = { ...entityBase('clip', HUMAN_ACTOR), kind: 'audio', trackId: audioTrack.id, assetId: asset.id, name: 'Paste audio', color: '#abc', startTick: 960, durationTicks: 960, muted: false, gainDb: 0, fadeIn: { durationTicks: 0, curve: 'linear' }, fadeOut: { durationTicks: 0, curve: 'linear' }, loopEnabled: false, sourceStartSample: 0, sourceDurationSamples: 64, transposeSemitones: 0, stretchMode: 'repitch', reverse: false, warpMarkers: [] };
  const trackReference = (trackId: string) => { const t = project.tracks[trackId]; return { revision: t.revision, kind: t.kind, createdAt: t.createdAt, createdBy: t.createdBy }; };
  const assetReference = { revision: asset.revision, kind: asset.kind, createdAt: asset.createdAt, createdBy: asset.createdBy, sha256: asset.sha256, byteLength: asset.byteLength, sampleRate: asset.sampleRate, channels: asset.channels, durationSamples: asset.durationSamples };
  const operations = [{ kind: 'clip.add' as const, clip: midi, expectedTrackReference: trackReference(midi.trackId) }, { kind: 'clip.add' as const, clip: audio, expectedTrackReference: trackReference(audio.trackId), expectedAssetReference: assetReference }]; return { project, audioTrack, asset, midi, audio, operations, trackReference, assetReference };
}

describe('captured clip insertion references', () => {
  it('admits exact observed track and audio descriptor guards through the canonical public transaction schema', () => {
    const h = fixture(); const edit = transaction(h.project, 'Guarded paste', h.operations); expect(ProjectTransactionSchema.parse(edit).operations).toEqual(h.operations);
  });
  it('rejects a changed later audio asset identity atomically even when a replacement keeps its ID and initial revision', () => {
    const h = fixture(); const peer = applyProjectTransaction(h.project, transaction(h.project, 'Replace unreferenced source', [{ kind: 'asset.delete', assetId: h.asset.id, expectedRevision: 0 }, { kind: 'asset.add', asset: { ...h.asset, sha256: 'd'.repeat(64) } }])).project; const before = structuredClone(peer); expect(peer.assets[h.asset.id].revision).toBe(h.assetReference.revision); expect(() => applyProjectTransaction(peer, transaction(peer, 'Rejected paste', h.operations))).toThrow(/asset reference changed/i); expect(peer).toEqual(before); expect(peer.clips).toEqual({});
  });
});

describe('clip insertion reference lifecycles', () => {
  it('gives fresh audio warp children the authenticated new-edit attribution and preserves their musical values', () => {
    const h = fixture(); const actor: Actor = { id: 'paste-agent', kind: 'agent', name: 'Paste fixture', color: '#abc' }; h.audio.warpMarkers = [{ ...entityBase('warp'), revision: 7, sourceSample: 10, projectTick: 20 }, { ...entityBase('warp'), revision: 9, sourceSample: 30, projectTick: 80 }]; const before = structuredClone(h.audio);
    const next = applyProjectTransaction(h.project, transaction(h.project, 'Fresh warp insertion', h.operations), { authenticatedActor: actor }).project.clips[h.audio.id] as AudioClip;
    expect(h.audio).toEqual(before); expect(next.createdBy).toBe(actor.id); expect(next.warpMarkers.map(marker => [marker.id, marker.sourceSample, marker.projectTick])).toEqual(before.warpMarkers.map(marker => [marker.id, marker.sourceSample, marker.projectTick]));
    for (const marker of next.warpMarkers) expect(marker).toMatchObject({ revision: 0, createdBy: actor.id, updatedBy: actor.id, createdAt: next.createdAt, updatedAt: next.updatedAt });
  });

  it('undoes and redoes the complete insertion while retaining an independent later project title', () => {
    const h = fixture(); const inserted = applyProjectTransaction(h.project, transaction(h.project, 'Mixed insertion history', h.operations)); let current = applyProjectTransaction(inserted.project, transaction(inserted.project, 'Independent title', [{ kind: 'project.rename', name: 'Independent' }])).project;
    for (let cycle = 0; cycle < 3; cycle++) {
      current = applyHistoryPatches(current, inserted.inversePatches, HUMAN_ACTOR, 'Undo insertion', 'undo', inserted.patches); expect(current.clips).toEqual({}); expect(current.name).toBe('Independent');
      current = applyHistoryPatches(current, inserted.patches, HUMAN_ACTOR, 'Redo insertion', 'redo', inserted.inversePatches); expect(current.tracks[h.midi.trackId].clipIds).toEqual([h.midi.id]); expect(current.tracks[h.audio.trackId].clipIds).toEqual([h.audio.id]); expect(current.name).toBe('Independent'); expect(current.assets[h.asset.id]).toEqual(h.asset);
    }
  });

  it('inserts a complete mixed batch without advancing the captured track or asset revisions', () => {
    const h = fixture(); const before = structuredClone(h.project); const result = applyProjectTransaction(h.project, transaction(h.project, 'Mixed insertion', h.operations));
    expect(h.project).toEqual(before); expect(result.project.tracks[h.midi.trackId].clipIds).toEqual([h.midi.id]); expect(result.project.tracks[h.audio.trackId].clipIds).toEqual([h.audio.id]);
    for (const operation of h.operations) expect(result.project.tracks[operation.clip.trackId].revision).toBe(operation.expectedTrackReference.revision);
    expect(result.project.assets[h.asset.id]).toEqual(h.asset); expect(result.project.clips[h.audio.id]).toMatchObject({ startTick: 960, durationTicks: 960, sourceDurationSamples: 64 });
  });

  it.each(['track', 'asset'] as const)('rejects a stale later %s revision without installing the earlier MIDI clip', kind => {
    const h = fixture(); const peer = structuredClone(h.project); if (kind === 'track') peer.tracks[h.audioTrack.id].revision++; else peer.assets[h.asset.id].revision++;
    const before = structuredClone(peer); expect(() => applyProjectTransaction(peer, transaction(peer, 'Stale mixed insertion', h.operations))).toThrow(/revision/i); expect(peer).toEqual(before); expect(peer.clips).toEqual({});
  });

  it.each(['kind', 'createdAt', 'createdBy'] as const)('rejects same-ID target %s replacement even at the captured revision', field => {
    const h = fixture(); const peer = structuredClone(h.project); const target = peer.tracks[h.midi.trackId]; if (field === 'kind') target.kind = 'midi'; else if (field === 'createdAt') target.createdAt = '2020-01-01T00:00:00.000Z'; else target.createdBy = 'replacement-owner';
    const before = structuredClone(peer); expect(() => applyProjectTransaction(peer, transaction(peer, 'Replaced target', h.operations))).toThrow(/target track reference changed/i); expect(peer).toEqual(before);
  });

  it.each(['kind', 'createdAt', 'createdBy', 'sha256', 'byteLength', 'sampleRate', 'channels', 'durationSamples'] as const)('rejects a changed later audio source %s at the captured revision', field => {
    const h = fixture(); const peer = structuredClone(h.project); const source = peer.assets[h.asset.id];
    if (field === 'kind') source.kind = 'audition'; else if (field === 'createdAt') source.createdAt = '2020-01-01T00:00:00.000Z'; else if (field === 'createdBy') source.createdBy = 'replacement-owner'; else if (field === 'sha256') source.sha256 = 'd'.repeat(64); else if (field === 'byteLength') source.byteLength++; else if (field === 'sampleRate') source.sampleRate = 44100; else if (field === 'channels') source.channels = 2; else source.durationSamples = 65;
    const before = structuredClone(peer); expect(() => applyProjectTransaction(peer, transaction(peer, 'Changed source', h.operations))).toThrow(/asset reference changed/i); expect(peer).toEqual(before); expect(peer.clips).toEqual({});
  });

  it('distinguishes absent source descriptor fields from recorded values', () => {
    const h = fixture(); const peer = structuredClone(h.project); delete peer.assets[h.asset.id].sampleRate; const before = structuredClone(peer);
    expect(() => applyProjectTransaction(peer, transaction(peer, 'Removed descriptor', h.operations))).toThrow(/asset reference changed/i); expect(peer).toEqual(before);
    const guarded = h.operations.map(operation => operation.clip.kind === 'audio' ? { ...operation, expectedAssetReference: { ...h.assetReference, sampleRate: undefined } } : operation);
    expect(applyProjectTransaction(peer, transaction(peer, 'Matching absent rate', guarded)).project.clips[h.audio.id]).toBeDefined();
  });

  it.each(['track', 'asset'] as const)('rejects a missing later %s before any mixed insertion', kind => {
    const h = fixture(); const peer = structuredClone(h.project); if (kind === 'track') { delete peer.tracks[h.audioTrack.id]; peer.trackOrder = peer.trackOrder.filter(id => id !== h.audioTrack.id); } else delete peer.assets[h.asset.id];
    const before = structuredClone(peer); expect(() => applyProjectTransaction(peer, transaction(peer, 'Missing reference', h.operations))).toThrow(/does not exist/i); expect(peer).toEqual(before);
  });

  it('reads references after preceding operations and rolls back the whole batch on their conflict', () => {
    const h = fixture(); const before = structuredClone(h.project);
    expect(() => applyProjectTransaction(h.project, transaction(h.project, 'Sequential read', [{ kind: 'track.update', trackId: h.audioTrack.id, changes: { name: 'Changed before insertion' } }, ...h.operations]))).toThrow(/revision/i); expect(h.project).toEqual(before);
  });

  it('retains legacy unguarded insertion and rejects an asset guard on MIDI content', () => {
    const h = fixture(); const legacy = h.operations.map(operation => ({ kind: 'clip.add' as const, clip: operation.clip }));
    expect(Object.keys(applyProjectTransaction(h.project, transaction(h.project, 'Legacy insertion', legacy)).project.clips)).toEqual([h.midi.id, h.audio.id]);
    expect(() => applyProjectTransaction(h.project, transaction(h.project, 'Invalid MIDI asset guard', [{ ...h.operations[0], expectedAssetReference: h.assetReference }]))).toThrow(/require an audio clip/i); expect(h.project.clips).toEqual({});
  });

  it.each([
    { revision: -1 }, { revision: Number.MAX_SAFE_INTEGER + 1 }, { createdAt: 'yesterday' }, { kind: 'other' }, { createdBy: '' }, { externalPath: '/not-an-authority' },
  ])('strictly rejects malformed track reference fields %j', changes => {
    const h = fixture(); const edit = transaction(h.project, 'Invalid guard', h.operations); const raw = { ...edit, operations: [{ ...h.operations[0], expectedTrackReference: { ...h.operations[0].expectedTrackReference, ...changes } }] }; expect(() => ProjectTransactionSchema.parse(raw)).toThrow();
  });

  it.each([{ sha256: 'x' }, { byteLength: 1.5 }, { sampleRate: 0 }, { channels: 65 }, { durationSamples: -1 }, { sessionGrant: 'not-authority' }])('strictly rejects malformed asset reference fields %j', changes => {
    const h = fixture(); const raw = { ...transaction(h.project, 'Invalid asset guard', h.operations), operations: [{ ...h.operations[1], expectedAssetReference: { ...h.assetReference, ...changes } }] }; expect(() => ProjectTransactionSchema.parse(raw)).toThrow();
  });
});
