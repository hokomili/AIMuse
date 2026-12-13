import { join } from 'node:path';
import { describe, it } from 'vitest';
import { BANK_REFERENCE_KINDS, bankReference } from '../fixtures/pcm-reference-inputs';
import { checkPcmReference } from '../fixtures/check-pcm-reference';

const root = process.env.AIMUSE_BANK_RUN_ROOT;
if (!root) throw new Error('Fresh owned sample-bank reference root required.');

describe('reproducible sample-bank PCM source references', () => {
  it.each(BANK_REFERENCE_KINDS)('matches independently specified %s PCM or complete analysis', async kind => {
    const fixture = await bankReference(kind, join(root, 'inputs'));
    await checkPcmReference(fixture, join(root, `reference-${kind}`));
  });
});
