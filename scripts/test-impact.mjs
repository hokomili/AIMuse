// Local/PR selection only. Release stages use the explicit complete commands.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { platformTestExcludes } from './test-platform.mts';
import { resolveRendererOutputSelection } from './playwright-output.mjs';

const manifest = JSON.parse(readFileSync(new URL('./initial-snapshot-manifest.json', import.meta.url)));
const paths = [...manifest.rootFiles, ...manifest.files, ...manifest.trees];
const unit = file => /^tests\/.+\.test\.(ts|mjs)$/.test(file);
const ui = file => /^tests\/renderer-browser\/.+\.spec\.ts$/.test(file);
const code = file => /\.(?:[cm]?js|mts|tsx?)$/.test(file);
const clean = file => file.replaceAll('\\', '/');
const allowed = path => !path.split('/').some(part => !part || part === '.' || part === '..') &&
  (paths.includes(path) || manifest.trees.some(tree => path.startsWith(tree + '/')));
const git = args => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 ** 2 });
const names = args => git([...args, '-z', '--', ...paths]).split('\0').filter(Boolean);
const source = path => {
  if (!allowed(path) || realpathSync.native(path) !== resolve(path)) throw new Error('Unexpected source path ' + path);
  return readFileSync(path, 'utf8');
};

export function changes(base = 'HEAD') {
  if (!/^(HEAD(?:[~^]\d*)?|[0-9a-f]{7,40})$/i.test(base)) throw new Error('Expected HEAD, a parent, or a commit hash.');
  return [...new Set([...names(['diff', '--no-renames', '--name-only', base]),
    ...names(['ls-files', '--others', '--exclude-standard'])])];
}

// Follow imports backwards, including barrel exports, lazy modules, aliases,
// fixture harnesses and literal source reads in structural checks.
export function affected(changed, files, read = source, disclosures = new Set()) {
  const touched = new Set(changed);
  if (changed.every(path => unit(path) || ui(path) || path.endsWith('.md'))) return touched;
  const inputs = new Set([...files, ...changed]);
  const readers = new Map();
  function edge(path, reader) {
    if (!readers.has(path)) readers.set(path, new Set());
    readers.get(path).add(reader);
  }
  // runnerImport resolves from the executable's directory. The integration
  // test spawns that executable, so neither link is a static module import.
  edge('scripts/cli-source.ts', 'scripts/aimuse.mjs');
  edge('scripts/aimuse.mjs', 'tests/main/cli.test.ts');
  for (const file of files) {
    if (!code(file)) continue;
    const text = read(file);
    for (const [, spec] of text.matchAll(/(?:\bfrom\s*|\b(?:import|require)\s*\(?\s*|\b(?:readFileSync|readFile|resolve|join)\(\s*)['"]([^'"\r\n]+)['"]/g)) {
      let target = spec.replace(/^@aimuse\/core$/, 'packages/core/src/index.ts')
        .replace(/^@(main|common|renderer)\//, 'src/$1/');
      if (target.startsWith('.')) target = posix.join(posix.dirname(file), target);
      const stem = target.replace(/\.m?js$/, '');
      for (const candidate of [target, stem + '.ts', stem + '.tsx', stem + '.mjs', stem + '.mts', stem + '/index.ts', stem + '/index.tsx']) {
        if (inputs.has(candidate)) edge(candidate, file);
      }
    }
  }
  for (const file of touched) {
    for (const consumer of readers.get(file) ?? []) {
      // A test that only opens the dialog never mounts a closed field group.
      // Only cut this one assembly edge for an explicitly changed lazy editor
      // with a known interaction. Keep direct consumers and shared changes.
      if (consumer === 'src/renderer/VariantsDialog.tsx' && disclosures.has(file)) continue;
      touched.add(consumer);
    }
  }
  return touched;
}

// A body-only change selects the declaration, including all rows of an
// affected table. Never narrow a helper, hook, import or deletion this way.
export function changedLines(text, diff, ts, isUnit = false) {
  const file = ts.createSourceFile('spec.ts', text, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length) return [];
  const line = offset => file.getLineAndCharacterOfPosition(offset).line + 1;
  const bodies = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
        (node.expression.text === 'test' || (isUnit && node.expression.text === 'it'))) {
      const fn = node.arguments.at(-1);
      if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isBlock(fn.body)) {
        bodies.push([line(node.getStart()), line(fn.body.getStart()), line(fn.body.end)]);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  const lines = new Set();
  for (const hunk of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(hunk[1]), size = Number(hunk[2] ?? 1);
    const body = bodies.find(([, first, last]) => start > first && start + size - 1 < last);
    if (!size || !body) return [];
    lines.add(body[0]);
  }
  return [...lines];
}

// The browser opens these editors through the running app. A spec can
// exercise a draft without importing its component. Index calls inside test
// bodies once and choose an edit and a recovery for the changed editor.
function draftProbes(text) {
  const ts = createRequire(import.meta.url)('typescript');
  const file = ts.createSourceFile('variants.spec.ts', text, ts.ScriptTarget.Latest, true);
  const cases = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'test') {
      const body = node.arguments.at(-1);
      if (body && ts.isArrowFunction(body)) {
        cases.push({ line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
          title: node.arguments[0].getText(file), body: body.getText(file) });
      }
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  const families = {
    ListPropertyDraft: /Variant(?:TrackName|SectionEnergy|MarkerStyle)Draft/,
    SfxDeliverableDraft: /VariantSfxDeliverable(?:Name|Seed|Tags)EditDraft/,
    DrumLayerDraft: /VariantDrumLayer(?:Band|Gain)EditDraft/,
    DrumPadDraft: /VariantDrumPad(?:Gain|Choke)EditDraft/,
    SamplerZoneDraft: /VariantSamplerZone(?:Tune|Gain)EditDraft/,
    MidiNoteGroupDraft: /VariantMidiNoteGroup(?:Property|Move)Draft/,
  };
  return name => {
    const stem = name.replace('LyricsDraft', 'LyricDraft').replace(/(Meter|Tempo)NewDraft$/, '$1Add')
      .replace(/(Meter|Tempo)DeleteDraft$/, '$1Delete');
    const call = new RegExp('(?:prepare|begin)' + (families[name]?.source ?? stem) + '\\s*\\(');
    const matches = cases.filter(item => call.test(item.body));
    if (!matches.length) return [];
    const action = matches.find(item => /submits strict|keyboard|shows complete originals|saves only/i.test(item.title)) ?? matches[0];
    const recovery = matches.find(item => /cancel|reload|stale/i.test(item.title) && item.line !== action.line);
    return recovery ? [action.line, recovery.line] : [action.line];
  };
}

// Browser fixtures load the editor through Vite. For UI leaves without an
// explicit test import, retain a small, visible interaction at the component
// boundary. Never restrict a spec selected by a real dependency.
function editorProbes(changed, files, read, disclosures) {
  const rules = [
    [/\/(?:DraftPanel\.tsx|draft-lifecycle\.ts)$/, 'variants', 'variants compare shows|track name draft retains unsent|tempo curve pending close reopen|velocity shift draft Cancel by Escape'],
    [/VariantMidiGrooveDraft/, 'variant-midi-groove', 'offers explicit blank|submits strict selected12'],
    [/SelectiveVariantMergeDraft/, 'variants', 'selective variant merge .*offers deliberate'],
    [/InactiveVariantRemovalDraft/, 'variants', 'inactive variant removal .*offers deliberate'],
    [/VariantAutomationPointGroupScaleDraft/, 'variants', 'automation point group scaling draft submits strict'],
    [/VariantAutomationPointGroupMoveDraft/, 'variants', 'automation point group movement draft submits strict'],
    [/VariantAutomationPointGroupPropertyDraft/, 'variants', 'automation point group property draft submits strict'],
    [/VariantAutomationPointGroupDuplicationDraft/, 'variants', 'automation point group duplication draft submits strict'],
    [/VariantAutomationPointLaneCopyDraft/, 'variants', 'automation point lane copy draft submits strict'],
    [/variant.*compar/i, 'variants', 'variants compare shows|variant comparison text detail'],
    [/variant/i, 'variants', 'variants dialog requires|variants compare shows|variants stale focused name'],
    [/MarkerLane/, 'controls', 'arrangement marker waiting on|seeks to an arrangement marker'],
    [/SectionLane/, 'controls', 'waiting section edit on|dispatched section edit'],
    [/Timeline|Piano|MidiNote/, 'controls', 'draw tool creates|creates the first MIDI note'],
    [/Transport/, 'controls', 'plain Space from a non-control'],
    [/App\.tsx|EditorBootstrap|\.css$/, 'controls', 'command search navigates|starter library inserts|draw tool creates'],
  ];
  const checks = new Set();
  const variants = 'tests/renderer-browser/variants.spec.ts';
  let probe;
  for (const file of changed.filter(path => path.startsWith('src/renderer/'))) {
    const draft = /^src\/renderer\/(\w+Draft)\.tsx$/.exec(file)?.[1];
    if (draft && files.includes(variants)) {
      probe ??= draftProbes(read(variants));
      const locations = probe(draft);
      if (locations.length) {
        for (const line of locations) checks.add(variants + ':' + line);
        if (files.includes(file) && read(file).includes('<DraftPanel ')) disclosures.add(file);
        continue;
      }
    }
    const rule = rules.find(([match]) => match.test(file));
    if (!rule) continue;
    const path = 'tests/renderer-browser/' + rule[1] + '.spec.ts';
    if (!files.includes(path)) continue;
    const titles = new RegExp(rule[2], 'i');
    const lines = read(path).split('\n');
    let found = false;
    lines.forEach((line, i) => {
      if (!/\btest\(\s*['"\x60]/.test(line) || !titles.test(line)) return;
      found = true;
      checks.add(path + ':' + (i + 1));
    });
    if (!found) throw new Error('No matching interaction for ' + file + '. Update the test route.');
  }
  return [...checks];
}

export function selection(changed, files, read = source, scriptsOnly = false, browserRequested = false) {
  if (changed.some(path => !allowed(path))) throw new Error('Use manifest source paths relative to the checkout.');
  const disclosures = new Set();
  const probes = browserRequested ? editorProbes(changed, files, read, disclosures) : [];
  const touched = affected(changed, files, read, disclosures);
  const any = pattern => changed.some(path => pattern.test(path));
  const global = (!scriptsOnly && changed.includes('package.json')) || any(/^(?:package-lock\.json|tsconfig\.json|\.nvmrc|packages\/core\/package\.json)$/);
  const units = global || any(/^(?:tests\/setup-owned-fixtures\.ts|scripts\/test-(?:platform\.mts|capacity\.ts)|vitest(?:\.macos)?\.config\.ts)$/);
  const renderer = global || any(/^(?:index\.html|scripts\/test-capacity\.ts|playwright\.renderer\.config\.ts|vite\.renderer\.config\.ts|tests\/fixtures\/renderer-setup\.ts)$/);
  const native = any(/^(?:native\/|scripts\/native-build\.mjs)/);
  const staged = new Set();
  const excluded = platformTestExcludes(process.platform, {}, []);
  const tests = files.filter(file => unit(file) && !excluded.includes(file) && (units || touched.has(file)));
  if (changed.some(file => excluded.includes(file))) staged.add('Run sealed host checks separately on Windows with their declared inputs.');
  const browser = browserRequested ? files.filter(file => ui(file) && (renderer || touched.has(file))) : [];
  browser.push(...probes.filter(target => !browser.includes(target.split(':')[0])));
  if (changed.some(ui) || any(/^src\/renderer\//) || any(/^src\/common\//) || any(/^packages\/core\/src\//)) {
    staged.add('Optional UI check available via npm run focus -- <spec> "<title>"');
  }
  const performanceTests = files.filter(path => path.endsWith('.perf.ts') && (global || touched.has(path) || changed.includes('vitest.performance.config.ts')));
  if (performanceTests.length) staged.add('npm run test:performance -- ' + performanceTests.join(' '));
  if (global || any(/^(?:e2e\/|forge\.config|playwright\.config|build\/|src\/preload\/|scripts\/(?:release-|formal-|package-))/)) {
    staged.add('Packaging or release inputs changed. Keep packaged tests and distribution checks on their authorized host.');
  }
  const lint = changed.filter(path => code(path) && files.includes(path));
  if (changed.includes('eslint.config.mjs')) staged.add('Run npm run lint for the changed rules.');
  return { tests, browser, native, lint, typecheck: global || changed.some(path => /\.m?tsx?$/.test(path)), separate: [...staged] };
}

// Stay below CreateProcess' command-line limit even for a large shared dependency.
function batch(paths) {
  const groups = [];
  let length = 0;
  for (const file of paths) {
    if (!length || length + file.length > 24000) {
      groups.push([]);
      length = 0;
    }
    groups.at(-1).push(file);
    length += file.length + 3;
  }
  return groups;
}

export function targets(args) {
  const paths = new Set();
  const selectors = new Map();
  for (const raw of args) {
    const arg = clean(raw);
    const path = arg.replace(/:\d+$/, '');
    if (arg !== path && (!(ui(path) || unit(path)) || !/:[1-9]\d*$/.test(arg))) {
      throw new Error('Expected a Vitest file or renderer spec and positive declaration line.');
    }
    if (!paths.has(path)) selectors.set(path, new Set());
    if (arg === path) selectors.delete(path);
    else selectors.get(path)?.add(arg);
    paths.add(path);
  }
  return { paths: [...paths], selectors };
}

function run(file, args, env = process.env, flags = []) {
  const t = performance.now();
  const child = spawnSync(process.execPath, [...flags, file, ...args], { stdio: 'inherit', env, shell: false });
  if (child.error) throw child.error;
  console.log(file, args[0], ((performance.now() - t) / 1000).toFixed(2) + 's');
  if (child.signal || child.status) process.exit(child.status || 1);
}

export function runBrowser(files, pattern) {
  if (!files.length) throw new Error('Missing browser selection.');
  const { outputDir } = resolveRendererOutputSelection({ environment: { AIMUSE_RENDERER_PLAYWRIGHT_OUTPUT_DIR: resolve('test-results/focus-') } });
  mkdirSync(resolve('test-results'), { recursive: true });
  const dir = mkdtempSync(outputDir);
  console.log('Renderer output', dir);
  run('node_modules/@playwright/test/cli.js', ['test', '--config=playwright.renderer.config.ts',
    ...files.map(file => file.replaceAll('.', '\\.')), ...(pattern ? ['--grep', pattern] : [])],
  { ...process.env, AIMUSE_RENDERER_PLAYWRIGHT_OUTPUT_DIR: dir });
}

async function main() {
  if (process.env.AIMUSE_FORMAL_RUN_ROOT !== undefined) throw new Error('Affected selection is disabled for formal runs.');
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    base: { type: 'string', default: 'HEAD' }, plan: { type: 'boolean' }, verify: { type: 'boolean' },
    mac: { type: 'boolean' }, ui: { type: 'boolean' }, grep: { type: 'string' },
    testNamePattern: { type: 'string', short: 't' },
  } });
  const explicit = targets(positionals);
  const changed = positionals.length ? explicit.paths : changes(values.base);
  const files = [...new Set(names(['ls-files', '--cached', '--others', '--exclude-standard']))].filter(path => existsSync(path));
  const withoutScripts = text => {
    const metadata = JSON.parse(text);
    delete metadata.scripts;
    return JSON.stringify(metadata);
  };
  const scriptsOnly = !positionals.length && changed.includes('package.json') && files.includes('package.json') &&
    withoutScripts(source('package.json')) === withoutScripts(git(['show', values.base + ':package.json']));
  if (values.mac && values.ui) throw new Error('Use test:ui separately from macOS structural verification.');
  const plan = selection(changed, files, source, scriptsOnly, Boolean(values.ui));
  if (explicit.paths.some(path => !files.includes(path))) throw new Error('Unknown input. Use a current manifest file or --base for deleted paths.');
  if (values.ui && values.testNamePattern) throw new Error('Use --grep for renderer titles.');
  if (values.grep && values.ui && !positionals.length) plan.browser = files.filter(ui);
  if (values.grep && !plan.browser.length) throw new Error('No renderer file selected. Name a spec or use test:ui -- --grep <title>.');
  if (values.testNamePattern && !plan.tests.length) throw new Error('Name a source or Vitest file to use -t.');
  if (values.ui) plan.tests = [];
  const unitFiles = plan.tests.length;
  if (positionals.length) {
    const selected = path => [...(explicit.selectors.get(path) ?? [path])];
    plan.tests = plan.tests.flatMap(selected);
    plan.browser = plan.browser.flatMap(selected);
  } else if ((plan.tests.length || plan.browser.length) &&
      changed.every(file => ui(file) || unit(file) || file.endsWith('.md'))) {
    const { default: ts } = await import('typescript');
    const locations = path => {
      if (!changed.includes(path)) return [path];
      const diff = git(['diff', '--no-renames', '-U0', values.base, '--', path]);
      const lines = changedLines(source(path), diff, ts, unit(path));
      return lines.length ? lines.map(line => path + ':' + line) : [path];
    };
    plan.tests = plan.tests.flatMap(locations);
    plan.browser = plan.browser.flatMap(locations);
  }
  const verify = values.verify || values.mac;
  console.log('Affected checks', JSON.stringify({ changed, unitFiles, browserTargets: plan.browser.length, tests: plan.tests, browser: plan.browser,
    ...(verify ? { typecheck: plan.typecheck, lint: plan.lint, native: plan.native } : {}), separate: plan.separate }, null, 2));
  if (values.plan) return;
  const excluded = platformTestExcludes(process.platform, {}, []);
  if (!values.mac && ((plan.tests.length && !values.testNamePattern && unitFiles === files.filter(file =>
    unit(file) && !excluded.includes(file)).length) ||
    (plan.browser.length && !values.grep && files.filter(ui).every(path => plan.browser.includes(path))))) {
    throw new Error('These inputs affect a whole suite. Narrow the inputs or use the explicit complete command after impact review.');
  }
  if (!changed.length && !plan.browser.length) console.log('No changes against ' + values.base + '. No tests run. Supply --base HEAD~1 or paths to check a commit.');
  if (verify) for (const paths of batch(plan.lint)) run('node_modules/eslint/bin/eslint.js', paths, process.env, ['--max-old-space-size=6144']);
  if (verify && plan.typecheck) run('node_modules/typescript/bin/tsc', ['--noEmit', '--incremental',
    '--tsBuildInfoFile', 'node_modules/.cache/aimuse-development.tsbuildinfo']);
  for (const paths of batch(plan.tests)) run('node_modules/vitest/vitest.mjs', ['run', ...paths,
    ...(values.testNamePattern ? ['-t', values.testNamePattern] : [])]);
  if (verify && plan.native) run('scripts/native-build.mjs', ['test']);
  for (const paths of batch(plan.browser)) runBrowser(paths, values.grep);
  if (changed.length && !plan.tests.length && !plan.browser.length) console.log('No Vitest or browser cases selected.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
