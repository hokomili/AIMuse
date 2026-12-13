import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { atomicWriteJsonEvidence } from '../../scripts/qa-evidence.mjs';

it('queues only the matching evidence destination and releases it after a failed commit', async () => {
  const root = await mkdtemp(join(process.env.AIMUSE_HARNESS_FIXTURE_ROOT || tmpdir(), 'evidence-queue-'));
  const target = join(root, 'session.json');
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const current = () => readFile(target, 'utf8').then(JSON.parse);
  try {
    await atomicWriteJsonEvidence(target, { revision: 0 });
    const pending = atomicWriteJsonEvidence(target, { revision: 1 }, {
      beforeRename: async () => {
        entered.resolve();
        await release.promise;
        throw new Error('Interrupted publication');
      },
    });
    await Promise.race([entered.promise, pending]);
    const candidate = { revision: 2 };
    const next = atomicWriteJsonEvidence(target, candidate);
    candidate.revision = 99;
    const last = atomicWriteJsonEvidence(target, { revision: 3 }, {
      beforeRename: async () => expect(await current()).toEqual({ revision: 2 }),
    });
    const results = Promise.allSettled([pending, next, last]);
    try {
      await atomicWriteJsonEvidence(join(root, 'other.json'), { independent: true });
      expect(await current()).toEqual({ revision: 0 });
    } finally {
      release.resolve();
      await results;
    }
    expect(await results).toMatchObject([
      { status: 'rejected', reason: { message: 'Interrupted publication' } },
      { status: 'fulfilled', value: { revision: 2 } },
      { status: 'fulfilled', value: { revision: 3 } },
    ]);
    expect(await current()).toEqual({ revision: 3 });
    expect((await readdir(root)).sort()).toEqual(['other.json', 'session.json']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
