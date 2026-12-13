import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import ts from 'typescript';
import { captureSourceInputs, assertSourceInputsStable } from './package-subject.mjs';
import { inventoryContentTree } from './release-content-inventory.mjs';
import { readBoundArtifact } from './release-artifact-verifier.mjs';
import { inspectProtectedRunRoot } from './release-protected-root-verifier.mjs';
import { PRERELEASE_SCOPE, assertScopeSelection, releaseStages, stableStringify } from './release-scope.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex').toUpperCase();
const pathFrom = (root, path) => relative(root, path).split(sep).join('/');
const same = (a, b) => stableStringify(a) === stableStringify(b);
const check = (ok, why) => { if (!ok) throw new Error(why); };
const digest = async path => sha(await readFile(path));
const file = fileURLToPath(import.meta.url);
const clean = text => stripVTControlCharacters(String(text)).replaceAll('\r', '');
const unique = items => [...new Set(items)].sort();

// A complete accounting is essential. Never reinterpret a timeout, crash, setup
// failure, partial list, repeated attempt, interrupted run or package failure.
export function failedCases(stage, stdout, stderr) {
  // Windows reporters use ASCII status marks and native path separators.
  // Only normalize the path prefix. A backslash in a title is significant.
  const log = (clean(stdout) + '\n' + clean(stderr))
    .replace(/^ (?: *(?:✓|✘|ok|x|×) +\d+ |FAIL +(?:(?:\|[^|]+\||independent|model|exclusive) +)?)tests[\\/][\w./\\-]+\.(?:spec|test)\.(?:ts|mjs)(?=:\d+| > )/gm,
      prefix => prefix.replaceAll('\\', '/'));
  if (stage === 'verify-renderer') {
    const total = Number(/^Running (\d+) tests using \d+ workers?$/m.exec(log)?.[1]);
    const rows = [...log.matchAll(/^ +(✓|✘|ok|x|×) +(\d+) (tests\/renderer-browser\/[\w.-]+\.spec\.ts):(\d+):\d+ › (.+) \([\d.]+(?:ms|s|m)\) *$/gm)];
    const failures = rows.filter(row => !['✓', 'ok'].includes(row[1]));
    check(total && rows.length === total && new Set(rows.map(r => r[2])).size === total &&
      failures.length && failures.length === Number(/^ +(\d+) failed *$/m.exec(log)?.[1]) &&
      total - failures.length === Number(/^ +(\d+) passed \(/m.exec(log)?.[1]) &&
      !/^\s*\d+ (?:skipped|interrupted|flaky|did not run|errors? (?:occurred|was|were))/m.test(log), 'Incomplete renderer accounting.');
    // A changed parameterized body affects every example declared on its line.
    const declarations = new Set(failures.map(row => row[3] + ':' + row[4]));
    return rows.filter(row => declarations.has(row[3] + ':' + row[4]))
      .map(([, outcome, , path, line, title]) => ({ path, line: Number(line), title, failed: !['✓', 'ok'].includes(outcome) }));
  }
  check(stage === 'verify-tests', 'Only completed regression suites can be followed up.');
  const counts = /^ +Tests +(\d+) failed \| (\d+) passed(?: \| (\d+) skipped)? \((\d+)\)/m.exec(log);
  const failures = [...log.matchAll(/^ FAIL +(?:(?:\|[^|]+\||independent|model|exclusive) +)?(tests\/[\w./-]+\.test\.(?:ts|mjs)) > (.+)$/gm)];
  check(counts && failures.length === Number(counts[1]) && failures.length + Number(counts[2]) +
    Number(counts[3] ?? 0) === Number(counts[4]) && !/Failed Suites|Unhandled Errors|^ +Errors +\d+/m.test(log),
  'Incomplete Vitest accounting.');
  return failures.map(([, path, title]) => ({ path, title }));
}

// Read-only diagnostics for historical renderer interruptions. The release
// planner no longer schedules or accepts these as release follow-ups.
// An unstarted or interrupted body is still owed in full. An actual failure
// also invalidates passing examples sharing the repaired declaration.
export function interruptedCases(stdout) {
  const log = String(stdout).replaceAll('\r', '');
  const starts = [...log.matchAll(/^AIMUSE_RENDERER_START_V1 ([0-9a-f]{64})$/gm)];
  const ends = [...log.matchAll(/^AIMUSE_RENDERER_INTERRUPTED_V1 (.+)$/gm)];
  const total = Number(/^Running (\d+) tests using \d+ workers?$/m.exec(clean(log))?.[1]);
  check(starts.length === 1 && ends.length === 1 && starts[0].index < ends[0].index && total > 0, 'Missing renderer interruption inventory.');
  const rows = JSON.parse(ends[0][1]);
  check(Array.isArray(rows) && rows.length === total, 'Incomplete renderer inventory.');
  const seen = new Set(), failed = new Set();
  const inventory = rows.map(({ path, line, title, status }) => {
    check(/^tests\/renderer-browser\/[\w.-]+\.spec\.ts$/.test(path) && !path.includes('..') &&
      Number.isSafeInteger(line) && line > 0 && typeof title === 'string' && title.trim() && !title.includes('\0') &&
      ['passed', 'failed', 'interrupted', 'unstarted'].includes(status), 'Invalid interrupted test.');
    const key = path + '\0' + title;
    check(!seen.has(key), 'Duplicate renderer identity.');
    seen.add(key);
    if (status === 'failed') failed.add(path + ':' + line);
    return { path, line, title };
  });
  check(sha(Buffer.from(JSON.stringify(inventory))) === starts[0][1].toUpperCase(), 'Renderer declarations changed.');
  check(rows.some(row => row.status === 'passed') && rows.some(row => ['interrupted', 'unstarted'].includes(row.status)),
    'Cannot establish partial progress.');
  return rows.filter(row => row.status !== 'passed' || failed.has(row.path + ':' + row.line))
    .map(row => ({ ...row, failed: row.status === 'failed' }));
}

async function ref(root, path) {
  const bytes = await readFile(path);
  return { path: pathFrom(root, path), bytes: bytes.length, sha256: sha(bytes) };
}
async function put(root, path, data) {
  await writeFile(path, Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  return ref(root, path);
}
async function collect(root, inputs, declaration) {
  const { workspace, packageSubjectManifest, packageContentManifest, releaseArtifactsManifest } = inputs.paths;
  const contractPath = resolve(workspace, 'scripts/formal-release-contract.json');
  check(await digest(contractPath) === inputs.contract.sha256, 'Contract drift.');
  const contract = JSON.parse(await readFile(contractPath, 'utf8'));
  assertScopeSelection(inputs, contract);
  const stages = releaseStages(contract, inputs.level, inputs.scopeSelection.id);
  const executionReceipts = [], plans = [];
  for (const [i, stage] of stages.entries()) {
    const id = stage.id;
    const entry = await ref(root, join(root, 'execution', String(i + 1).padStart(2, '0') + '-' + id + '.receipt.json'));
    const receipt = JSON.parse(await readBoundArtifact(root, entry));
    const exit = receipt.termination.exitCode;
    const canCorrect = id === 'verify-tests' && i === stages.length - 1 && exit === 1;
    check(receipt.stageId === id && receipt.declaredInputs.sha256 === declaration.sha256 &&
      receipt.termination.signal === null && (exit === 0 || canCorrect), 'Invalid witness for ' + id);
    executionReceipts.push({ stageId: id, ...entry });
    if (canCorrect) {
      const stdout = await readBoundArtifact(root, receipt.stdout), stderr = await readBoundArtifact(root, receipt.stderr);
      const failed = failedCases(id, stdout, stderr);
      for (const path of unique(failed.map(c => c.path))) {
        check(!path.includes('..'), 'Invalid test path.');
        plans.push({ stage: id, receipt: entry.sha256, path, cases: failed.filter(c => c.path === path) });
      }
    }
  }
  check(plans.length, 'No failed Vitest cases.');
  const subject = await ref(root, packageSubjectManifest);
  const manifest = JSON.parse(await readBoundArtifact(root, subject));
  const observations = {
    schemaVersion: 3, kind: 'aimuse-formal-release-automation-observations', acceptanceVerdict: null,
    releasePhase: 'AUTOMATION_COMPLETE_AWAITING_INDEPENDENT_VERIFICATION', level: 3,
    protectedRunRoot: { path: pathFrom(workspace, root), ...inputs.protectedRunRoot },
    runLease: await ref(root, join(root, 'run-lease.json')), declaredInputs: declaration,
    packageSubject: { path: subject.path, sha256: subject.sha256, identitySha256: manifest.subject.identitySha256 },
    executionReceipts, packageContent: await ref(root, packageContentManifest), releaseArtifacts: await ref(root, releaseArtifactsManifest),
  };
  return { observations, plans };
}

// Only allow edits inside the named, independently reviewed failed test bodies.
// A shared helper, suite hook, runner configuration or product edit invalidates this route.
export function assertIsolatedEdit(before, after, path, cases) {
  const lines = new Set(cases.map(c => c.line));
  const original = ts.createSourceFile(path, before, ts.ScriptTarget.Latest, true);
  const fixed = ts.createSourceFile(path, after, ts.ScriptTarget.Latest, true);
  const masks = [[], []];
  const masked = new Set();
  for (const [i, statement] of original.statements.entries()) {
    const call = testCall(statement);
    if (!call) continue;
    const line = 1 + original.getLineAndCharacterOfPosition(call.getStart(original)).line;
    if (!lines.has(line)) continue;
    const replacement = testCall(fixed.statements[i]);
    check(replacement, 'Missing repaired test declaration.');
    masked.add(line);
    for (const [index, node] of [call, replacement].entries()) {
      const body = node.arguments.at(-1);
      check(body && ts.isArrowFunction(body) && ts.isBlock(body.body), 'Unsupported test body.');
      masks[index].push([body.body.getStart(), body.body.end]);
    }
  }
  check(masked.size === lines.size, 'Cannot isolate failed test bodies.');
  const outside = (text, spans) => {
    for (const [a, b] of spans.reverse()) text = text.slice(0, a) + text.slice(b);
    return text;
  };
  check(outside(before, masks[0]) === outside(after, masks[1]), 'Shared renderer dependency changed.');
}
function testCall(statement) {
  while (statement && ts.isForOfStatement(statement)) statement = statement.statement;
  if (!statement || !ts.isExpressionStatement(statement)) return;
  const call = statement.expression;
  if (ts.isCallExpression(call) && call.expression.getText() === 'test') return call;
}

async function scope(inputs, correction, commit, plans) {
  const git = { gitPath: inputs.toolchain.externalTools.git.canonicalPath, gitEnvironment: inputs.executionEnvironment };
  const original = inputs.sourceInputs;
  assertSourceInputsStable(original, await captureSourceInputs(inputs.paths.workspace, git));
  const current = await captureSourceInputs(correction, git);
  check(current.gitHead === commit && original.entries.length === current.entries.length, 'Unreviewed repair checkout.');
  const deps = inputs.toolchain.contentInventories.installedDependencies.inventory;
  const expected = JSON.parse(await readBoundArtifact(inputs.paths.formalRunRoot, deps));
  const actual = await inventoryContentTree({ role: 'installedDependencies', root: join(correction, 'node_modules'),
    allowedExternalRoots: [join(correction, 'packages/core')] });
  // Rebase only absolute symlink destinations. File digests and modes must match.
  const normalized = expected.entries.map(entry => entry.type !== 'symlink' ? entry : {
    ...entry, canonicalTarget: resolve(correction, relative(inputs.paths.workspace, entry.canonicalTarget)),
    ...(entry.target.startsWith(inputs.paths.workspace) ? { target: resolve(correction, relative(inputs.paths.workspace, entry.target)) } : {}),
  });
  check(same(normalized, actual.entries), 'Repair dependencies differ from the original declaration.');
  const changes = [];
  for (const [index, before] of original.entries.entries()) {
    const after = current.entries[index];
    if (same(before, after)) continue;
    const plan = plans.find(p => p.path === before.path);
    check(plan?.stage === 'verify-tests' && before.path === after.path && before.mode === after.mode, 'Change outside failed test files: ' + before.path);
    changes.push({ before, after });
  }
  return { correction, commit, entriesSha256: current.workspaceInputsSha256, dependenciesSha256: actual.entriesSha256, changes };
}

async function command(inputs, repair, plan) {
  check(plan.stage === 'verify-tests', 'Only Vitest files can be rerun in a release follow-up.');
  const tool = inputs.toolchain.javascriptTools.vitest;
  const script = join(repair.correction, relative(inputs.paths.workspace, tool.requestedPath));
  check(await digest(script) === tool.sha256, 'Test runner changed.');
  return { node: inputs.toolchain.externalTools.node.canonicalPath, args: [script, 'run', plan.path, '--reporter=json'],
    cwd: repair.correction, env: { ...inputs.executionEnvironment } };
}
export function checkResult(plan, json) {
  if (plan.stage === 'verify-renderer') {
    const passed = [];
    function walk(suite, parents) {
      for (const spec of suite.specs ?? []) {
        const [test] = spec.tests;
        const [result] = test.results;
        check(spec.ok && spec.tests.length === 1 && test.expectedStatus === 'passed' &&
          test.results.length === 1 && result.status === 'passed' && !result.retry &&
          plan.path === 'tests/renderer-browser/' + spec.file.replaceAll('\\', '/'), 'Focused renderer case did not pass.');
        passed.push([...parents, spec.title].join(' › '));
      }
      for (const nested of suite.suites ?? []) walk(nested, [...parents, nested.title]);
    }
    for (const suite of json.suites) walk(suite, []);
    check(!json.errors.length && same(passed.sort(), plan.cases.map(c => c.title).sort()), 'Focused renderer case set changed.');
    return;
  }
  const [suite] = json.testResults;
  check(json.success && json.testResults.length === 1 && suite.name.replaceAll('\\', '/').endsWith('/' + plan.path) &&
    suite.status === 'passed' && suite.assertionResults.length && suite.assertionResults.every(c => c.status === 'passed'),
  'Affected Vitest file did not pass in full.');
  const names = suite.assertionResults.map(c => [...c.ancestorTitles, c.title].join(' > '));
  check(plan.cases.every(c => names.includes(c.title)), 'Failed Vitest assertion missing from follow-up.');
}

async function controls() {
  const paths = ['release-follow-up.mjs', 'release-evidence-verifier.mjs', 'release-level-certifier.mjs'];
  return Object.fromEntries(await Promise.all(paths.map(async name => [name, await digest(join(dirname(file), name))])));
}
export async function checkToolPins(inputs, follow, expected) {
  check(inputs.level === 3 && inputs.scopeSelection?.id === PRERELEASE_SCOPE && /^[A-F0-9]{64}$/.test(expected) &&
    await digest(follow) === expected, 'Invalid follow-up pin or scope.');
  for (const name of ['package-subject', 'release-artifact-verifier', 'release-scope', 'release-protected-root-verifier',
    'release-content-inventory', 'package-subject-verifier']) {
    const path = 'scripts/' + name + '.mjs';
    check(await digest(join(dirname(file), name + '.mjs')) === inputs.controls[path]?.sha256,
      'Follow-up dependency drifted from original controls: ' + path);
  }
  const { tools } = JSON.parse(await readFile(follow, 'utf8'));
  check(same(tools, await controls()), 'Follow-up tools drifted.');
}
export async function verifyFollowUp(inputs, declaration, observations, proofPath, expected) {
  check(same(declaration, await ref(inputs.paths.formalRunRoot, join(inputs.paths.formalRunRoot, 'declared-release-inputs.json'))),
    'Original inputs changed.');
  const root = inputs.paths.formalRunRoot;
  const proof = JSON.parse(await readBoundArtifact(root, { ...await ref(root, proofPath), sha256: expected }));
  await checkToolPins(inputs, proofPath, expected);
  const { plans, observations: derived } = await collect(root, inputs, declaration);
  check(same(observations, { ...derived, createdAt: proof.createdAt }) &&
    proof.observations.sha256 === sha(Buffer.from(JSON.stringify(observations, null, 2) + '\n')) &&
    proof.reason?.trim() && proof.kind === 'aimuse-regression-follow-up' && plans.length === proof.runs.length,
  'Follow-up does not match original execution evidence.');
  const { correction, commit } = proof.repair;
  check(same(proof.repair, await scope(inputs, correction, commit, plans)), 'Follow-up source drifted.');
  for (const [index, plan] of plans.entries()) {
    const run = proof.runs[index];
    const spec = await command(inputs, proof.repair, plan);
    check(same(plan, run.plan) && same(spec, run.command) && run.exitCode === 0 && run.signal === null,
      'Focused command does not cover the failed cases.');
    await readBoundArtifact(root, run.stderr);
    checkResult(plan, JSON.parse(await readBoundArtifact(root, run.stdout)));
  }
  return { path: pathFrom(root, proofPath), sha256: expected, repairCommit: commit, reason: proof.reason,
    stages: unique(plans.map(p => p.stage)), correctedCases: plans.flatMap(p => p.cases) };
}

export async function runFollowUp({ root, inputsSha256, correction, commit, reason }) {
  check(reason?.trim() && /^[0-9a-f]{40}$/.test(commit), 'Provide the reviewed fixture commit and cause.');
  const inputPath = join(root, 'declared-release-inputs.json');
  const declaration = await ref(root, inputPath);
  check(declaration.sha256 === inputsSha256, 'Declared input digest mismatch.');
  const inputs = JSON.parse(await readBoundArtifact(root, declaration));
  check(root === inputs.paths.formalRunRoot && inputs.scopeSelection?.id === PRERELEASE_SCOPE && inputs.level === 3,
    'Expected the original public prerelease root.');
  const observed = await inspectProtectedRunRoot({ workspace: inputs.paths.workspace, formalRunRoot: root });
  check(same(observed.identity, inputs.protectedRunRoot.identity), 'Formal root changed.');
  const { observations, plans } = await collect(root, inputs, declaration);
  correction = await realpath(correction);
  const repair = await scope(inputs, correction, commit, plans);
  const id = 'follow-up-' + randomUUID();
  const folder = join(root, id);
  await mkdir(folder, { mode: 0o700 });
  const runs = [];
  for (const [index, plan] of plans.entries()) {
    const spec = await command(inputs, repair, plan);
    const result = spawnSync(spec.node, spec.args, { cwd: spec.cwd, env: spec.env, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (result.error) throw result.error;
    const stdout = await put(root, join(folder, index + '.stdout.json'), result.stdout);
    const stderr = await put(root, join(folder, index + '.stderr.log'), result.stderr);
    check(!result.signal && result.status === 0, 'Focused check failed. See ' + folder);
    checkResult(plan, JSON.parse(result.stdout));
    runs.push({ plan, command: spec, stdout, stderr, exitCode: result.status, signal: result.signal });
  }
  check(same(repair, await scope(inputs, correction, commit, plans)), 'Follow-up source changed during execution.');
  const createdAt = new Date().toISOString();
  const record = await put(root, join(folder, 'observations.json'), { ...observations, createdAt });
  const proof = await put(root, join(folder, 'receipt.json'), {
    kind: 'aimuse-regression-follow-up', id, createdAt, tools: await controls(), repair, reason, observations: record, runs,
  });
  return { observations: record, proof, cases: plans.flatMap(p => p.cases) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const options = Object.fromEntries(['root', 'inputs', 'correction', 'commit', 'reason'].map(k => [k, { type: 'string' }]));
  const { values } = parseArgs({ options });
  const result = await runFollowUp({ ...values, inputsSha256: values.inputs });
  console.log(JSON.stringify(result, null, 2));
}
