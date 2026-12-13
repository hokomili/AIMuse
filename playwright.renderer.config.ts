import { testCapacity } from './scripts/test-capacity';
import { defineConfig } from '@playwright/test';
import { resolveRendererOutputSelection } from './scripts/playwright-output.mjs';
import { installOwnedFixtureEnvironment } from './tests/fixtures/owned-fixture-environment';

const rendererOutput = resolveRendererOutputSelection({ workspace: __dirname });
// Several suites validate output isolation during discovery, before test setup.
installOwnedFixtureEnvironment();
const rendererBrowserExecutable = process.env.AIMUSE_RENDERER_BROWSER_EXECUTABLE;

export default defineConfig({
  testDir: './tests/renderer-browser',
  globalSetup: './tests/fixtures/renderer-setup.ts',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  // Keep small hosts serial. Large renderer specs opt into independent groups.
  // Workers share static bytes only. Browsers, projects and locks are isolated.
  workers: testCapacity().browsers,
  outputDir: rendererOutput.outputDir,
  reporter: [['list'], ['./scripts/renderer-cost.ts']],
  use: {
    ...(rendererBrowserExecutable
      ? { launchOptions: { executablePath: rendererBrowserExecutable } }
      : { channel: 'chrome' as const }),
    headless: true,
    actionTimeout: 30_000,
    // Even discarded traces serialize each action. On Windows keep the
    // failure screenshot and call log, with --trace on for focused diagnosis.
    trace: process.platform === 'win32' ? 'off'
      : { mode: 'retain-on-failure', sources: false, snapshots: false, screenshots: false },
    screenshot: 'only-on-failure',
  },
});
