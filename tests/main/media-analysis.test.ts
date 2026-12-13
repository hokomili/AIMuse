import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createId, entityBase, HUMAN_ACTOR, nowIso } from '@aimuse/core';
import { analyzePcm, MediaManager } from '../../src/main/media-manager';
import { AudioEngineController } from '../../src/main/audio-engine';
import { AuthorityManager } from '../../src/main/authority-manager';
import { RecoveryJournal } from '../../src/main/journal';
import { ProjectService } from '../../src/main/project-service';
import { TransactionTraceStore } from '../../src/main/trace-store';
import { encodeFloat32Wav } from '../../src/main/wav';

describe('independent-channel media analysis', () => {
  it('preserves waveform energy, onsets and pitch/tempo estimates when a stereo channel is inverted', () => {
    const rate = 8000; const frames = rate * 4;
    const tone = Float32Array.from({ length: frames }, (_, i) => i % 4000 < 1600 ? 0.5 * Math.sin(2 * Math.PI * 440 * i / rate) : 0);
    const same = analyzePcm({ sampleRate: rate, frames, channels: 2, data: [tone, tone.slice()] }, 'same');
    const opposite = analyzePcm({ sampleRate: rate, frames, channels: 2, data: [tone, Float32Array.from(tone, value => -value)] }, 'opposite');
    expect(opposite.waveform.map(bin => bin.rms)).toEqual(same.waveform.map(bin => bin.rms));
    expect(opposite.waveform.some(bin => bin.max >= 0.49 && bin.min <= -0.49)).toBe(true);
    expect(opposite.transientSamples).toEqual(same.transientSamples); expect(opposite.transientSamples.length).toBeGreaterThan(1);
    expect(opposite.estimatedKey).toBe(same.estimatedKey); expect(opposite.estimatedKey).toBeDefined();
    expect(opposite.estimatedTempo).toBe(same.estimatedTempo); expect(opposite.estimatedTempo).toBeDefined();
  });
  it('retains float values above unity and averages channel power instead of summing their samples', () => {
    const values = new Float32Array(4096).fill(2);
    const mono = analyzePcm({ sampleRate: 48000, frames: 4096, channels: 1, data: [values] }, 'mono');
    expect(mono.waveform[0]).toEqual({ min: 2, max: 2, rms: 2 });
    const stereo = analyzePcm({ sampleRate: 48000, frames: 4096, channels: 2, data: [values, new Float32Array(4096)] }, 'left');
    expect(stereo.waveform[0]).toEqual({ min: 0, max: 2, rms: Math.SQRT2 });
  });
  it('keeps digital silence empty of tempo, key and transient estimates', () => {
    const analysis = analyzePcm({ sampleRate: 8000, frames: 32000, channels: 2, data: [new Float32Array(32000), new Float32Array(32000)] }, 'silent');
    expect(analysis.waveform.every(bin => bin.min === 0 && bin.max === 0 && bin.rms === 0)).toBe(true);
    expect(analysis.transientSamples).toEqual([]); expect(analysis.estimatedKey).toBeUndefined(); expect(analysis.estimatedTempo).toBeUndefined();
  });
  it('persists the same nonempty spectrogram for identical and opposite-polarity stereo', async () => {
    const root = await mkdtemp(join(tmpdir(), 'aimuse-stereo-analysis-')); const audio = new AudioEngineController();
    try {
      const projects = new ProjectService({ appVersion: 'test', checkpointRoot: join(root, 'checkpoints'), journal: new RecoveryJournal(join(root, 'recovery')), trace: new TransactionTraceStore(join(root, 'traces')), audio });
      await projects.initialize(); const projectId = projects.getActiveProjectId()!;
      const media = new MediaManager(join(root, 'managed'), projects, new AuthorityManager());
      const tone = Float32Array.from({ length: 8000 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * i / 8000));
      const spectra: string[] = [];
      for (const polarity of [1, -1]) {
        const bytes = encodeFloat32Wav([tone, Float32Array.from(tone, sample => sample * polarity)], 8000); const path = join(root, `${polarity}.wav`); await writeFile(path, bytes);
        const asset = { ...entityBase('asset'), kind: 'audio' as const, name: 'Same tone', mimeType: 'audio/wav', sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length, storage: 'linked' as const, externalPath: path };
        expect((await projects.apply({ id: createId('tx'), clientOperationId: createId('source'), projectId, actor: HUMAN_ACTOR, label: 'Analysis source', createdAt: nowIso(), operations: [{ kind: 'asset.add', asset }], checkpointPolicy: 'none' })).status).toBe('committed');
        const result = await media.analyze(projectId, asset.id);
        expect(result.analysis.waveform.some(bin => bin.rms > 0.3)).toBe(true);
        const spectrum = await readFile(projects.getAssetSource(projectId, result.spectrogramAssetId)!, 'utf8');
        expect([...spectrum.matchAll(/85% ([\d.e+-]+)%/g)].some(match => Number(match[1]) > 60)).toBe(true);
        spectra.push(spectrum);
        expect(await readFile(path)).toEqual(bytes);
      }
      expect(spectra[1]).toBe(spectra[0]);
    } finally { await audio.stop(); await rm(root, { recursive: true, force: true }); }
  });
});
