import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { expect, it } from 'vitest';
import { rendererCoreBoundary } from '../../scripts/renderer-core-boundary.mjs';

async function compile(name, entry, extra = '') {
  const base = process.env.AIMUSE_RC2_EVIDENCE_ROOT;
  const requested = base ? join(resolve(base), name) : await mkdtemp(join(tmpdir(), `aimuse-rc2-${name}-`));
  if (base) await mkdir(requested);
  // Vite canonicalizes importers; the fixture's policy root must use the same
  // identity (macOS /var and /private/var can name the same temporary directory).
  const root = await realpath(requested);
  const core = join(root, 'core'); await mkdir(core);
  await writeFile(join(core, 'helper.mjs'), `import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
${extra}
export const browserValue = 42;
export function engineHash(value) { return createHash('sha256').update(value).digest('hex'); }
export function engineEqual(a, b) { return isDeepStrictEqual(a, b); }
`);
  await writeFile(join(root, 'entry.mjs'), entry.replaceAll('CORE_HELPER', JSON.stringify('./core/helper.mjs')));
  try {
    const result = await build({ configFile: false, envDir: false, publicDir: false, logLevel: 'silent', plugins: [rendererCoreBoundary(core)], build: { write: false, minify: true, lib: { entry: join(root, 'entry.mjs'), formats: ['es'], fileName: 'entry' } } });
    const chunks = (Array.isArray(result) ? result : [result]).flatMap(value => value.output).filter(value => value.type === 'chunk');
    await writeFile(join(root, 'result.json'), JSON.stringify({ status: 'built', chunks: chunks.map(c => ({ fileName: c.fileName, sha256: createHash('sha256').update(c.code).digest('hex'), code: c.code })) }, null, 2));
    return chunks;
  } catch (error) {
    await writeFile(join(root, 'result.json'), JSON.stringify({ status: 'refused', message: error instanceof Error ? error.message : String(error) }, null, 2));
    throw error;
  }
}

it('builds browser helpers only after engine-only imports are completely removed', async () => {
  const chunks = await compile('boundary-unused', "import { browserValue } from CORE_HELPER; export const answer = browserValue + 1;");
  expect(chunks).toHaveLength(1);
  expect(chunks[0].code).toContain('43');
  expect(chunks[0].code).not.toContain('node:');
  expect(chunks[0].code).not.toContain('AIMUSE_NODE_ONLY_CORE_MUST_BE_REMOVED');
});

it('refuses a browser bundle that would retain engine hashing', async () => {
  await expect(compile('boundary-hash', "import { engineHash } from CORE_HELPER; export const answer = engineHash('abc');")).rejects.toThrow('Node-only Core dependency remained in renderer');
});

it('refuses a browser bundle that would retain engine strict equality', async () => {
  await expect(compile('boundary-equality', "import { engineEqual } from CORE_HELPER; export const answer = engineEqual({a: 1}, {a: 1});")).rejects.toThrow('Node-only Core dependency remained in renderer');
});

it('refuses an unrecognized Core Node import rather than emitting an empty browser fallback', async () => {
  await expect(compile('boundary-unknown', "import { engineFile } from CORE_HELPER; export const answer = engineFile();", "import { readFileSync } from 'node:fs'; export const engineFile = () => readFileSync('unused');")).rejects.toThrow('Core browser build cannot import node:fs');
});
