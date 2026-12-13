import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import RendererCost from '../../scripts/renderer-cost.ts';
import { assertIsolatedEdit, checkResult, failedCases, interruptedCases } from '../../scripts/release-follow-up.mjs';

const path = 'tests/renderer-browser/editor.spec.ts';
const log = [
  'Running 3 tests using 2 workers',
  '  ✓   3 ' + path + ':2:5 › Other (803ms)',
  '  ✘   1 ' + path + ':1:5 › drift name (5.2s)',
  '  ✓   2 ' + path + ':1:5 › drift owner (1.2s)',
  '  1 failed', '  2 passed (7.1s)',
].join('\n');

it('accounts for completed renderer failures and retests all examples sharing each repaired body', () => {
  const stage = 'verify-renderer';
  const cases = failedCases(stage, log, '');
  expect(cases.map(c => [c.title, c.failed])).toEqual([['drift name', true], ['drift owner', false]]);
  const windows = log.replaceAll('/', '\\').replaceAll('✓', 'ok').replaceAll('✘', 'x');
  expect(failedCases(stage, windows, '')).toEqual(cases);
  const specs = cases.map(c => ({ title: c.title, file: 'editor.spec.ts', ok: true,
    tests: [{ expectedStatus: 'passed', results: [{ status: 'passed', retry: 0 }] }] }));
  const review = () => checkResult({ stage, path, cases }, { errors: [], suites: [{ specs }] });
  expect(review).not.toThrow();
  specs[0].tests[0].results[0].retry = 1;
  expect(review).toThrow(/did not pass/);
  specs.shift();
  expect(review).toThrow(/case set/);
  expect(() => failedCases(stage, log.replace('3 tests', '4 tests'), '')).toThrow(/Incomplete/);
  expect(() => failedCases(stage, log + '\n  1 skipped', '')).toThrow(/Incomplete/);
  expect(() => failedCases('package-artifact-once', log, '')).toThrow(/regression suites/);
});

it('allows a reviewed in-body correction and refuses a changed shared helper, title or parameter list', () => {
  const before = "function setup() { return 1; }\nfor (const v of ['a','b']) test('a ' + v, async () => { await check(v); });";
  const cases = [{ line: 2 }];
  const after = before.replace('await check', 'await ready(); await check');
  expect(() => assertIsolatedEdit(before, after, path, cases)).not.toThrow();
  expect(() => assertIsolatedEdit(before, after.replace('return 1', 'return 2'), path, cases)).toThrow();
  expect(() => assertIsolatedEdit(before, after.replace("'a '", "'new '"), path, cases)).toThrow();
  expect(() => assertIsolatedEdit(before, after.replace(",'b'", ''), path, cases)).toThrow();
});

it('requires the failed Vitest name in a green file and rejects collection failures', () => {
  const stdout = ' Tests  1 failed | 23 passed | 1 skipped (25)';
  const stderr = ' FAIL  tests/main/edit.test.ts > guard > stale';
  const stage = 'verify-tests';
  const cases = failedCases(stage, stdout, stderr);
  expect(failedCases(stage, stdout, stderr.replaceAll('/', '\\'))).toEqual(cases);
  for (const label of ['independent', 'exclusive', 'model', '|model|']) {
    const labeled = stderr.replace('FAIL  ', 'FAIL   ' + label + '  ');
    expect(failedCases(stage, stdout, labeled)).toEqual(cases);
    expect(failedCases(stage, stdout, labeled.replaceAll('/', '\\'))).toEqual(cases);
  }
  const result = { success: true, testResults: [{ name: '/work/tests/main/edit.test.ts', status: 'passed',
    assertionResults: [{ status: 'passed', ancestorTitles: ['guard'], title: 'stale' }] }] };
  const verify = () => checkResult({ stage, path: cases[0].path, cases }, result);
  expect(verify).not.toThrow();
  result.testResults[0].assertionResults[0].title = 'other';
  expect(verify).toThrow(/missing/);
  expect(() => failedCases(stage, stdout, stderr + '\nFailed Suites 1')).toThrow();
});

it('resumes only unfinished cases and repaired declarations from a witnessed renderer inventory', async () => {
  const cases = ['done', 'sibling', 'broken', 'started', 'waiting'].map((title, i) => ({
    location: { file: resolve(path), line: [1, 2, 2, 3, 4][i] }, title,
    parent: { type: 'describe', title: 'edit' }, expectedStatus: 'passed',
    results: [{ status: ['passed', 'passed', 'failed', 'interrupted', 'skipped'][i], retry: 0, workerIndex: i === 4 ? -1 : 0 }],
  }));
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('AIMUSE_FORMAL_RUN_ROOT', 'formal');
  try {
    const reporter = new RendererCost();
    reporter.onBegin({}, { allTests: () => cases });
    await reporter.onEnd({ status: 'interrupted' });
    const captured = () => ['Running 5 tests using 2 workers', ...output.mock.calls.flat()].join('\r\n');
    const stdout = captured();
    expect(interruptedCases(stdout).map(c => [c.title, c.failed, c.status])).toEqual([
      ['edit › sibling', false, 'passed'], ['edit › broken', true, 'failed'],
      ['edit › started', false, 'interrupted'], ['edit › waiting', false, 'unstarted'],
    ]);
    expect(() => interruptedCases(log)).toThrow(/Missing/);
    expect(() => interruptedCases(stdout.replace('5 tests', '6 tests'))).toThrow(/Incomplete/);
    expect(() => interruptedCases(stdout.replace('waiting', 'other'))).toThrow(/changed/);
    expect(() => interruptedCases(stdout.replace('unstarted', 'skipped'))).toThrow(/Invalid/);
    output.mockClear();
    reporter.onError({ message: 'worker error' });
    await reporter.onEnd({ status: 'interrupted' });
    expect(captured()).not.toContain('AIMUSE_RENDERER_INTERRUPTED');
  } finally {
    output.mockRestore();
    vi.unstubAllEnvs();
  }
});
