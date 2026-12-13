import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import type { AIMuseProject, MediaAsset } from '@aimuse/core';
import { decodeWav, type DecodedWav } from './wav';
import { readBoundedWavBytes } from './read-wav-bytes';
import { inspectWav } from './wav-inspection';
import { assertVerifiedWavPcmCapacity, renderWavSourceByteLimit, wavFileCapacityMessage, type WavPcmBankBudget } from './wav-source-capacity';

/** Read and decode the same verified bytes; no cache survives a render. */
export async function readRenderWav(project: AIMuseProject, asset: MediaAsset, maxBytes?: number, pcmBudget?: WavPcmBankBudget): Promise<DecodedWav> {
  const path = asset.storage === 'embedded' && project.projectPath ? resolve(project.projectPath, asset.relativePath ?? join('assets', asset.sha256)) : asset.externalPath;
  if (!path) throw new Error(`${asset.name}: source path is missing.`);
  const decoded = await (async () => {
    const byteLimit = renderWavSourceByteLimit(maxBytes, asset.byteLength);
    const bytes = await readBoundedWavBytes(path, byteLimit, asset.byteLength, wavFileCapacityMessage(byteLimit));
    if (bytes.length !== asset.byteLength || createHash('sha256').update(bytes).digest('hex') !== asset.sha256.toLowerCase()) throw new Error('WAV source no longer matches its recorded asset identity. Reimport the file before rendering.');
    const header = inspectWav(bytes);
    if (header.channels > 2 || header.sampleRate < 8000 || header.sampleRate > 192000) throw new Error('rendering supports mono/stereo WAV at 8–192 kHz.');
    assertVerifiedWavPcmCapacity(header);
    const release = pcmBudget?.reserve(header);
    try { return decodeWav(bytes); }
    catch (cause) { release?.(); throw cause; }
  })().catch((error: unknown) => { throw new Error(`${asset.name}: ${error instanceof Error ? error.message : String(error)}`); });
  return decoded;
}
