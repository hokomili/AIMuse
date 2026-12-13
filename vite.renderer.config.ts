import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { rendererCoreBoundary } from './scripts/renderer-core-boundary.mjs';

// Parallel Playwright servers force a fresh Core prebundle. Keep their writes
// separate, while reusing the same bounded slots when a worker exits.
const slot = process.env.TEST_PARALLEL_INDEX;
const rendererCache = slot && /^\d+$/u.test(slot) ? 'aimuse-renderer-worker-' + slot : 'aimuse-renderer';

export default defineConfig({
  envDir: false,
  publicDir: false,
  cacheDir: resolve(process.env.XDG_CACHE_HOME || resolve(__dirname, 'node_modules', '.vite'), rendererCache),
  // A browser check uses a fixed source snapshot and needs no filesystem watch.
  ...(slot ? { server: { watch: null } } : {}),
  css: { postcss: {} },
  plugins: [react(), rendererCoreBoundary()],
  // Linked Core can change without a lockfile change; refresh its development bundle.
  optimizeDeps: { include: ['@aimuse/core'], force: true },
  resolve: { alias: { '@aimuse/core': resolve(__dirname, 'packages/core/src/index.ts'), '@common': resolve(__dirname, 'src/common'), '@renderer': resolve(__dirname, 'src/renderer') } },
  build: { sourcemap: true },
});
