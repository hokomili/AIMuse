import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RENDER_REFERENCE_KINDS, rendererReference } from '../fixtures/pcm-reference-inputs';
import { assertReferenceWav, referenceFloatWav } from '../fixtures/pcm-reference-oracle';
import { checkPcmReference } from '../fixtures/check-pcm-reference';

const root = process.env.AIMUSE_PCM_RUN_ROOT;
if (!root) throw new Error('Fresh owned PCM reference root required.');

describe('reproducible renderer PCM source references', () => {
  it.each(RENDER_REFERENCE_KINDS)('matches independently specified %s PCM or complete analysis', async kind => {
    const fixture = await rendererReference(kind, join(root, 'inputs'));
    await checkPcmReference(fixture, join(root, `reference-${kind}`));
  });
  it.each(['sample', 'timing', 'routing', 'geometry'] as const)('rejects a representative wrong %s result with the same output oracle', async fault => {
    const fixture = await rendererReference('prefader-send', join(root, 'rejection-inputs'));
    const wrong = fixture.expected.map(channel => [...channel]);
    if (fault === 'sample') wrong[0][17] += 0.125;
    if (fault === 'timing') for (const channel of wrong) channel.unshift(channel.pop()!);
    if (fault === 'routing') for (const channel of wrong) for (let i = 0; i < channel.length; i++) channel[i] *= 2 / 3; // Incorrect post-fader send: 1x instead of 1.5x.
    const bytes = referenceFloatWav(wrong);
    if (fault === 'geometry') bytes.writeUInt32LE(44_100, 24);
    expect(() => assertReferenceWav(bytes, fixture.expected)).toThrow();
  });
});
