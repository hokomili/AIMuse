import { exclusive, fileWorkers, groupedTests } from './vitest.config.js';
import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  envDir: false,
  cacheDir: resolve(process.env.XDG_CACHE_HOME || resolve(__dirname, 'node_modules', '.vite'), 'aimuse-vitest-macos'),
  resolve: {
    alias: {
      '@aimuse/core': resolve(__dirname, 'packages/core/src/index.ts'),
      '@common': resolve(__dirname, 'src/common'),
      '@main': resolve(__dirname, 'src/main'),
    },
  },
  test: {
    cache: false,
    pool: 'forks',
    isolate: true,
    maxWorkers: fileWorkers,
    setupFiles: ['./tests/setup-owned-fixtures.ts'],
    environment: 'node',
    projects: groupedTests([
      'tests/core/**/*.test.ts',
      'tests/main/**/*.test.ts',
      'tests/renderer/**/*.test.ts',
      'tests/native/audio-playback-mode-source.test.ts',
      'tests/scripts/portability.test.mjs',
      'tests/scripts/platform-test-routing.test.ts',
      'tests/scripts/macos-structure.test.mjs',
      'tests/scripts/macos-coreaudio-smoke.test.mjs',
    ], [...exclusive.filter(glob => glob.startsWith('tests/main/')), 'tests/native/audio-playback-mode-source.test.ts']),
  },
});
