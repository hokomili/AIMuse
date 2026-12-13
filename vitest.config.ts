import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
import { testCapacity } from './scripts/test-capacity';

import { platformTestExcludes } from './scripts/test-platform.mjs';
export { platformTestExcludes, WINDOWS_SEALED_TESTS } from './scripts/test-platform.mjs';

// Bound CPU and memory pressure. Tests within a file share mocks and stay serial.
export const fileWorkers = testCapacity().files;

export const exclusive = [
  'tests/main/mcp-stdio-bridge.test.ts',
  'tests/main/mcp-host.test.ts',
  'tests/main/rc2-dependency-integration.test.ts',
  'tests/main/*capacity*.test.ts',
  'tests/main/*pack*.test.ts',
  'tests/main/*render*.test.ts',
  'tests/scripts/qa-*.test.mjs',
  'tests/scripts/qa-*.test.ts',
  'tests/native/**/*.test.ts',
];

export function groupedTests(include: string[], serial: string[]) {
  // Avoid hundreds of full process launches on Windows for the model
  // and in-process variant suites. Keep native and process tests in forks.
  const threaded = process.platform === 'win32'
    ? ['tests/core/**/*.test.ts', 'tests/renderer/**/*.test.ts', 'tests/main/human-variant-*.test.ts']
    : [];
  return [
    ...(threaded.length ? [{ extends: true as const, test: {
      name: 'model', include: threaded, exclude: serial, pool: 'threads' as const,
      isolate: true, sequence: { groupOrder: 0 },
    } }] : []),
    { extends: true as const, test: {
      name: 'independent', include, exclude: [...serial, ...threaded], sequence: { groupOrder: 0 },
    } },
    { extends: true as const, test: {
      name: 'exclusive', include: serial, maxWorkers: 1, fileParallelism: false, sequence: { groupOrder: 1 },
    } },
  ];
}

export default defineConfig({
  envDir: false,
  cacheDir: resolve(process.env.XDG_CACHE_HOME || resolve(__dirname, 'node_modules', '.vite'), 'aimuse-vitest'),
  resolve: {
    alias: {
      '@aimuse/core': resolve(__dirname, 'packages/core/src/index.ts'),
      '@common': resolve(__dirname, 'src/common'),
      '@main': resolve(__dirname, 'src/main'),
    },
  },
  test: {
    cache: false,
    environment: 'node',
    pool: 'forks',
    isolate: true,
    maxWorkers: fileWorkers,
    fileParallelism: fileWorkers > 1,
    testTimeout: process.platform === 'win32' ? 15_000 : 5_000,
    setupFiles: ['./tests/setup-owned-fixtures.ts'],
    exclude: platformTestExcludes(),
    projects: groupedTests(['tests/**/*.test.ts', 'tests/**/*.test.mjs'], exclusive),
    coverage: { reporter: ['text', 'html'] },
  },
});
