import { access } from 'node:fs/promises';
import { posix, resolve, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { testCapacity } from '../../scripts/test-capacity';
import { isFixtureChild } from '../fixtures/owned-source-root';
import { WINDOWS_SEALED_TESTS, platformTestExcludes } from '../../vitest.config.js';

describe('ordinary platform test routing', () => {
  it('bounds the two worker pools by host CPU, memory and platform', () => {
    const gib = 1024 ** 3;
    expect(testCapacity('win32', 12, 32 * gib)).toEqual({ files: 6, browsers: 8 });
    expect(testCapacity('win32', 64, 8 * gib)).toEqual({ files: 2, browsers: 2 });
    expect(testCapacity('win32', 1, gib)).toEqual({ files: 1, browsers: 1 });
    expect(testCapacity('darwin', 12, 32 * gib)).toEqual({ files: 3, browsers: 4 });
  });

  it('recognizes owned files on both platforms and refuses siblings, traversal and drive changes', () => {
    for (const [paths, root] of [[win32, 'E:\\run\\case-1'], [posix, '/run/case-1']] as const) {
      expect(isFixtureChild(root, paths.join(root, 'checkpoints', 'new.json'), paths)).toBe(true);
      for (const path of [root, root + '0/another-case', root + '/../escape', paths.dirname(root), 'relative.wav']) {
        expect(isFixtureChild(root, path, paths)).toBe(false);
      }
    }
    expect(isFixtureChild('E:\\run', 'F:\\run\\file', win32)).toBe(false);
  });

  it('keeps Windows source checks active and requires a dedicated, bound invocation for audible teardown', () => {
    const checkpoint = 'tests/native/audio-teardown.checkpoint.test.ts';
    const inputs = { AIMUSE_AUD02_RUN_ROOT: 'run', AIMUSE_AUD02_AUDIO_EXE: 'binary' };
    expect(platformTestExcludes('win32', {}, [])).toEqual([checkpoint]);
    expect(platformTestExcludes('win32', inputs, ['run'])).toEqual([checkpoint]);
    for (const key of Object.keys(inputs)) {
      expect(platformTestExcludes('win32', { ...inputs, [key]: undefined }, [checkpoint])).toEqual([checkpoint]);
    }
    expect(platformTestExcludes('win32', inputs, [checkpoint])).toEqual([]);
    expect(platformTestExcludes('darwin', inputs, [checkpoint])).toEqual([...WINDOWS_SEALED_TESTS]);
  });

  it('excludes only the exact sealed Windows/coordinator partition on Darwin', async () => {
    expect(platformTestExcludes('darwin')).toEqual([...WINDOWS_SEALED_TESTS]);
    expect(new Set(WINDOWS_SEALED_TESTS).size).toBe(WINDOWS_SEALED_TESTS.length);
    await expect(Promise.all(WINDOWS_SEALED_TESTS.map((path) => access(resolve(path))))).resolves.toBeDefined();
  });
});
