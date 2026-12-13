#!/usr/bin/env node
// Source checkout launcher. Load the TypeScript entry without Forge, Chromium or a dev server.
import './require-node24.mjs';
import { dirname, join } from 'node:path';
import { runnerImport } from 'vite';

const root = dirname(import.meta.dirname);
// Keep the loader open for lazy renderer and file-format imports until the command exits.
const { module: { exitCode } } = await runnerImport(join(root, 'scripts/cli-source.ts'), {
  root, configFile: false, envFile: false, logLevel: 'error',
  define: { __dirname: JSON.stringify(join(root, 'src/main')) },
  resolve: { alias: {
    '@aimuse/core': join(root, 'packages/core/src/index.ts'),
    '@main': join(root, 'src/main'),
    '@common': join(root, 'src/common'),
  } },
});
process.exitCode = exitCode;
