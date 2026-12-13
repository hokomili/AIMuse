import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { changedLines, selection, targets } from '../../scripts/test-impact.mjs';

describe('development impact selection', () => {
  const spec = 'tests/renderer-browser/controls.spec.ts';
  const unit = 'tests/main/score.test.ts';
  const files = {
    'packages/core/src/score.ts': '',
    'packages/core/src/index.ts': "export * from " + "'./score.js'",
    'src/main/score.ts': "import '@aimuse/core'",
    [unit]: "import '@main/score'",
    'tests/main/other.test.ts': '',
    'tests/renderer-browser/harness.tsx': "import '@renderer/MarkerLane'",
    'src/renderer/MarkerLane.tsx': '',
    'src/renderer/VariantTempoDraft.tsx': '<DraftPanel label="Tempo" />',
    'src/renderer/VariantsDialog.tsx': "import " + "'@renderer/VariantTempoDraft'",
    'tests/renderer-browser/history.spec.ts': "import " + "'@renderer/VariantsDialog'",
    'tests/renderer-browser/variants.spec.ts': [
      "test('variants dialog requires selection', () => {})",
      "test('tempo keyboard', () => { prepareVariantTempoDraft(); })",
      "test('tempo reload', () => { beginVariantTempoDraft(); })",
    ].join('\n'),
    [spec]: "test('seeks to an arrangement marker', () => {})",
    'tests/renderer-browser/marker.spec.ts': "import " + "'./harness'",
  };
  const select = (...paths) => selection(paths, Object.keys(files), path => files[path]);

  const uiPlan = (...paths) => selection(paths, Object.keys(files), path => files[path], false, true);

  it('keeps browser work opt-in even for broad changes and direct spec paths', () => {
    for (const path of ['package-lock.json', 'playwright.renderer.config.ts', 'src/renderer/MarkerLane.tsx', spec]) {
      expect(select(path).browser).toEqual([]);
    }
    expect(uiPlan(spec).browser).toEqual([spec]);
    expect(select('package-lock.json').tests).toContain(unit);
  });

  it('follows transitive imports through barrels, aliases and dynamic editor entry points', () => {
    expect(select('packages/core/src/score.ts')).toMatchObject({ tests: [unit], browser: [], typecheck: true });
    expect(uiPlan('src/renderer/MarkerLane.tsx').browser).toEqual(['tests/renderer-browser/marker.spec.ts', spec + ':1']);
    const variants = 'tests/renderer-browser/variants.spec.ts';
    expect(uiPlan('src/renderer/VariantTempoDraft.tsx').browser).toEqual([variants + ':2', variants + ':3']);
    expect(uiPlan('src/renderer/VariantsDialog.tsx').browser).toContain('tests/renderer-browser/history.spec.ts');
    expect(select(unit, 'native/src/dsp.cpp')).toMatchObject({ tests: [unit], browser: [], native: true });
  });

  it('distinguishes docs, shared configuration and out-of-scope inputs', () => {
    expect(select('docs/MCP.md')).toMatchObject({ tests: [], browser: [], native: false, typecheck: false });
    expect(select('vitest.config.ts').tests).toEqual([unit, 'tests/main/other.test.ts']);
    expect(() => select('src/../outside')).toThrow(/manifest/);
  });

  it('narrows changed bodies to declarations and falls back for hooks and deletions', () => {
    const body = "test.beforeEach(setup);\nfor (const v of values) test(v, () => {\n  expect(v).toBeDefined();\n});";
    const lines = diff => changedLines(body, diff, ts);
    expect(lines('@@ -3 +3 @@')).toEqual([2]);
    expect(lines('@@ -3 +3 @@\n@@ -1 +1 @@')).toEqual([]);
    expect(lines('@@ -3 +3,0 @@')).toEqual([]);
    const suite = "it('foo', () => {\n  run();\n});";
    expect(changedLines(suite, '@@ -2 +2 @@', ts, true)).toEqual([1]);
    expect(changedLines(suite.replace('it(', 'it.each(rows)('), '@@ -2 +2 @@', ts, true)).toEqual([]);
  });

  it('deduplicates failed locations on either host and honors the broader file when requested', () => {
    const line = spec + ':12';
    expect([...targets([line, line.replaceAll('/', '\\')]).selectors.get(spec)]).toEqual([line]);
    expect(targets([line, spec]).selectors.size).toBe(0);
    expect([...targets([unit + ':2', unit + ':4']).selectors.get(unit)]).toEqual([unit + ':2', unit + ':4']);
    expect(() => targets([unit + ':0'])).toThrow(/positive/);
  });
});
