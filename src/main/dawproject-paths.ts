import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import type { MediaAsset } from '@aimuse/core';

export function dawAudioPath(asset: Pick<MediaAsset, 'sha256' | 'name'>): string {
  const extension = extname(asset.name).toLowerCase() || '.wav';
  if (!/^\.[a-z0-9]{1,10}$/.test(extension)) throw new Error(`${asset.name}: audio filename extension cannot be represented safely in DAWproject.`);
  return `audio/${asset.sha256.toLowerCase()}${extension}`;
}

/** Model IDs are arbitrary strings, not portable filenames. */
export function dawStatePath(assetId: string): string {
  return `plugins/${createHash('sha256').update(assetId).digest('hex')}.state`;
}
