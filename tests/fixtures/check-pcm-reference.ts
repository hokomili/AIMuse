import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from 'vitest';
import { validateProjectIntegrity } from '@aimuse/core';
import { renderProjectToWav } from '../../src/main/project-renderer';
import { assertReferenceWav, referenceSparseAnalysis } from './pcm-reference-oracle';
import type { PcmReferenceFixture } from './pcm-reference-inputs';

export async function checkPcmReference(fixture: PcmReferenceFixture, folder: string) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  validateProjectIntegrity(fixture.project);
  const destination = join(folder, 'output.wav'), before = JSON.stringify(fixture.project);
  const result = await renderProjectToWav({ project: fixture.project, destination, ...fixture.options });
  const common = { destination, durationSamples: fixture.expected[0].length, warnings: fixture.warnings };
  let output: { path: string; bytes: number; sha256: string } | undefined;
  if (fixture.options.analysisOnly) {
    const analysis = referenceSparseAnalysis(fixture.project, fixture.expected);
    // Published coefficient precision and independent direct-form arithmetic:
    // 5e-9 LU tolerance, with all other fields and every waveform bin exact.
    expect(result).toEqual({ ...common, analysis: { ...analysis, master: { ...analysis.master, integratedLufs: expect.closeTo(analysis.master.integratedLufs, 8) } } });
    await expect(readFile(destination)).rejects.toMatchObject({ code: 'ENOENT' });
  } else {
    expect(result).toEqual(common);
    const bytes = await readFile(destination); assertReferenceWav(bytes, fixture.expected);
    output = { path: destination, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  expect(JSON.stringify(fixture.project)).toBe(before);
  for (const input of fixture.inputs) expect(await readFile(input.path)).toEqual(input.bytes);
  const observation = { qualification: 'Fresh source/reference coverage; no historical-parent equivalence, formal, native or acoustic acceptance.', result, output, inputUnchanged: true, sources: fixture.inputs.map(input => ({ path: input.path, bytes: input.bytes.length, sha256: createHash('sha256').update(input.bytes).digest('hex') })) };
  await writeFile(join(folder, 'reference-observation.json'), JSON.stringify(observation, null, 2) + '\n', { flag: 'wx' });
}
