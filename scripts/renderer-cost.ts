import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestError, TestResult } from '@playwright/test/reporter';

// Reuse discovery and timings from the invocation already in progress. This
// reporter never changes selection, retries, test results or evidence paths.
export default class RendererCost implements Reporter {
  private files = new Map<string, { count: number; attempts: number; ms: number }>();
  private total = 0;
  private failed = new Set<string>();
  private inventory: TestCase[] = [];
  private broken = false;
  private pauseRequested = false;

  private identity(test: TestCase) {
    const titles = [test.title];
    for (let suite = test.parent; suite && suite.type === 'describe'; suite = suite.parent!) {
      if (suite.title) titles.unshift(suite.title);
    }
    return { path: relative(process.cwd(), test.location.file).replaceAll('\\', '/'), line: test.location.line, title: titles.join(' › ') };
  }

  onBegin(_config: FullConfig, suite: Suite) {
    const tests = suite.allTests();
    this.total = tests.length;
    // The release witness binds stdout. Commit to the inventory before any
    // test runs so a partial list can never be presented as a complete one.
    if (process.env.AIMUSE_FORMAL_RUN_ROOT && !process.argv.includes('--list')) {
      this.inventory = tests;
      const hash = createHash('sha256').update(JSON.stringify(tests.map(test => this.identity(test)))).digest('hex');
      console.log('AIMUSE_RENDERER_START_V1 ' + hash);
    }
    for (const test of tests) {
      const file = test.location.file;
      const row = this.files.get(file) ?? { count: 0, attempts: 0, ms: 0 };
      row.count++;
      this.files.set(file, row);
    }
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const row = this.files.get(test.location.file)!;
    row.attempts++;
    row.ms += result.duration;
    // Interrupt only Playwright. Killing the terminal group would also
    // terminate npm and the witness before either could record the outcome.
    const root = process.env.AIMUSE_FORMAL_RUN_ROOT;
    if (root && this.inventory.length && !this.pauseRequested && existsSync(join(root, 'pause-renderer'))) {
      this.pauseRequested = true;
      process.emit('SIGINT', 'SIGINT');
    }
    if (result.status !== 'skipped' && result.status !== test.expectedStatus) {
      this.failed.add(relative(process.cwd(), test.location.file).replaceAll('\\', '/') + ':' + test.location.line);
    }
  }

  onError(error: TestError) {
    this.broken = true;
    if (process.argv.includes('--list')) console.error(error.message ?? error.value);
  }

  async onEnd(result: FullResult) {
    if (result.status === 'interrupted' && this.inventory.length && !this.broken) {
      const entries = this.inventory.map(test => {
        const attempt = test.results[0];
        const status = test.expectedStatus !== 'passed' || test.results.length > 1 || attempt?.retry ? 'invalid'
          : !attempt || (attempt.status === 'skipped' && attempt.workerIndex === -1) ? 'unstarted' : attempt.status;
        return { ...this.identity(test), status };
      });
      console.log('AIMUSE_RENDERER_INTERRUPTED_V1 ' + JSON.stringify(entries));
      // Flush the entire inventory through the witness pipe before CLI exit.
      await new Promise<void>(resolve => process.stdout.write('', () => resolve()));
    }
    if (result.status === 'failed' && this.failed.size && !process.env.AIMUSE_FORMAL_RUN_ROOT) {
      console.log('After fixing the failure run npm run test:ui -- ' + [...this.failed].join(' '));
    }
    const rows = [...this.files].sort(([, a], [, b]) => b.ms - a.ms || b.count - a.count);
    if (result.status !== 'passed' && !this.total) return;
    const measured = rows.some(([, row]) => row.attempts > 0);
    const report = measured ? rows.slice(0, 5) : rows;
    console.log('Renderer · ' + this.total + ' selected in ' + rows.length + ' files' +
      (measured ? ' · ' + (result.duration / 1000).toFixed(1) + 's elapsed · largest cumulative case times' : ' · inventory only'));
    for (const [file, row] of report) {
      console.log('  ' + basename(file) + '  ' + row.count + ' cases' +
        (measured ? '  ' + row.attempts + ' attempts  ' + (row.ms / 1000).toFixed(1) + 's' : ''));
    }
  }
}
