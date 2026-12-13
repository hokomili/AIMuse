# Contributing to AIMuse

This guide covers local source changes, focused maintainer checks and reviewable checkpoints. Work on what the user asked for, and deliver one coherent behavior or correction. The project guide outside this repository holds accepted decisions; a historical report or passing source test does not establish acceptance for a later package.

## Work as an agent

Use the [direct CLI](CLI.md) first. Check `aimuse --where` and choose `--project DIR` or `--personal`. Use `tools` to discover commands. Keep one `stream` for edits, undo and jobs. Require `--live` for an open tab and verify the project ID. Check state after uncertain writes. Use the MCP bridge for explicit requests and compatibility only. Do not repin a production consumer to a source checkout.

## Read the current scope

Read the project guide first. It is kept outside this repository, in `../AGENTS.md`, with the how-to in `../docs/WORKFLOW.md`. [RELEASE_SCOPE.md](RELEASE_SCOPE.md) holds the frozen RC2 scope, and [FEATURE_TRACKER.md](FEATURE_TRACKER.md) holds each feature's status.

Search the source trees directly. Keep away from `test-results/`, which holds large retained evidence, and never open the protected incident files listed in `.gitignore`. For example:

```sh
rg -n 'audioSourceChange' src/renderer tests/renderer
rg --files src/renderer tests/renderer
git status --short -- src/renderer/audio-clip-edits.ts tests/renderer/audio-clip-edits.test.ts
```

The root connection.json, rename-visibility.json and identity-01-target.dat through identity-05-target.dat artifacts are protected, as is the quarantined correction tree named in the project guide. Do not open, hash, change permissions on, rename or remove them. Don't scan `test-results/` to find a subject; open a named report or manifest instead. Keep historical and failed evidence.

## Use the declared runtime

The project requires Node 24.x through [.nvmrc](../.nvmrc) and [package.json](../package.json). Check the active runtime before running tools:

```sh
node --version
node scripts/require-node24.mjs
```

Put Node 24 on PATH and use plain npm. As a fallback, when Node 24 can't be put on PATH or npm or child scripts might pick a different Node, run npm through [scripts/npm-node24.mjs](../scripts/npm-node24.mjs): `node scripts/npm-node24.mjs <npm args>`. It selects an existing Node 24 and npm CLI, propagates their paths, and installs no runtime. If discovery fails, set AIMUSE_NODE24_EXE and AIMUSE_NPM_CLI to the intended absolute executable/CLI paths. The wrapper must itself be launched with an available Node executable.

On a fresh checkout, or after `package-lock.json` changes, install the locked graph:

```sh
npm ci
```

Read [README.md](../README.md) and [MACOS_DEVELOPMENT.md](MACOS_DEVELOPMENT.md) for platform toolchain requirements. Dependency setup, native build and app launch have different effects; choose only the steps the task needs.

## Implement one bounded change

Keep canonical project rules in packages/core/src, service and authority behavior in src/main, shared wire contracts in src/common, and human controls in src/renderer. Consult [ARCHITECTURE.md](ARCHITECTURE.md), [AUTHORITY.md](AUTHORITY.md) and [MCP.md](MCP.md) for the affected contract. Human and authenticated agent surfaces should share canonical operations rather than applying separate model mutations.

Capture revisions and source identity when an interaction starts. A delayed edit or observation must preserve that subject through queueing and settlement. A new explicit retry may capture current state; an obsolete result must not change another project, selection or pending command. Preserve ordinary history and retain reported partial effects instead of cleaning them up automatically.

Preserve existing work and change only the selected source paths. A focused test should establish the meaningful boundary, failure or audible/source result; avoid tests that simply reproduce the implementation. Update affected behavior documents and tracker evidence without marking native acceptance from source fixtures.

## Finish a change

Pick a real outcome and its most important failure. Prefer exercising the public path. Extend an existing scenario when it already covers the setup. For repeated behavior, test the shared implementation once and the differences in a table. Documentation changes need a walkthrough. Changes to behavior need evidence specific to the risk.

Use Node 24 and a private temporary directory on the development drive. Pick one command for the question at hand. These commands are alternatives.

| Need | Command |
| --- | --- |
| See what the working tree affects, including new and deleted files | `npm run test:plan` |
| Exercise affected unit and integration tests | `npm test` |
| Include changed-file lint, TypeScript for typed edits and CTest for native changes | `npm run verify` |
| Compare a committed change | `npm run test:plan -- --base HEAD~1` or pass a commit hash |
| Check only the fix and its dependents | `npm test -- src/renderer/MarkerLane.tsx` or pass several relevant source or test files |
| Follow edits in Vitest without an initial run | `npm run test:watch` |
| Repeat specific unit or integration declarations | `npm test -- tests/scripts/release-follow-up.test.mjs:15` or pass several file and line pairs |
| Preview optional browser targets for a UI edit | `npm run test:plan -- --ui src/renderer/MarkerLane.tsx` |
| Repeat a failed UI declaration | Use the `npm run test:ui -- path:line` command from the failure, or pass one or more spec files and `--grep "title"` |

The default comparison is HEAD. A clean checkout has no pending changes. Explicit paths replace the diff. Review the reported selection and any separate checks. The selector follows local imports, exports, harnesses, aliases and literal source reads. To exercise UI behavior, opt in with `npm run test:ui -- <file>`. Dynamic editor loading has representative interactions for common components. Computed paths, IPC, native services and visual changes need judgment. Add the relevant focused interaction for any uncovered behavior. With UI selection enabled, a body-only browser change selects the declaration including its table rows. Hooks, helpers and deletions use the affected spec. For a small fix in a larger working tree, name the repair directly. Local verification reuses the TypeScript incremental cache. Complete source verification always checks types without it. Never treat an empty selection as evidence.

When only tests and documentation changed, the planner narrows edits wholly inside direct `it` or `test` bodies to their declaration lines. A change in shared setup, a deletion, an ambiguous table or a new file keeps the file selected. Explicit file paths always select the whole file unless a line or title filter is supplied.

Shared inputs can affect a whole layer. Review the plan before a complete check. `npm run test:unit:all` runs platform Vitest. `npm run verify:all` adds typecheck and lint. The default, broad fallback, CI and release commands on Mac and Windows omit standalone browser regression. Use `npm run test:renderer:headless` only for an explicitly requested complete browser investigation. RC3 still requires packaged Electron smoke, platform native and audio checks and distribution verification. Reuse valid results and explain any necessary full repeat first.

For a single behavior, select by title.

```sh
npm run focus -- tests/main/mcp-host.test.ts "musical score"
npm run focus -- tests/renderer-browser/controls.spec.ts "draw tool"
```

Pass several named Vitest files together for bounded parallel execution. A single Vitest file accepts an optional name pattern. With `focus`, a renderer spec requires a name pattern. It gives Playwright a fresh output directory. Inspect the rendered change for a UI task. Use changed-file lint and check types once across related contract changes. Keep prior failures. Fix the cause and repeat only the affected case. Report unrelated problems separately.

Finish when the user can perform the requested action, relevant risks have evidence and remaining limits are clear. No count targets, automatic escalation for large changes, repeated green runs or release gate for everyday work. Reserve full verification and packaged checks for a separately requested investigation or release. During a release, run the selected level once without duplicating its constituent commands. Carry forward evidence with unchanged inputs. Retest only a corrected behavior and its dependents. For each full rerun, explain to the user before starting which inputs changed and why narrower checks would leave a gap. See [focused release follow-up](TESTING.md#focused-release-follow-up).

## Choose the test layer

Start with the code that owns the decision. Share repeated production paths, then test each distinct rule once plus each caller's actual binding. For example, the variant editors share draft ownership, while each action still has an exact proposal and a visible result. A single rejected packet can prove multiple unknown keys only by asserting the entire list of rejected fields on an otherwise valid request.

With `test:ui`, a change to one lazy draft selects its interaction and available recovery example by the fixture calls in the browser test. Opening the containing dialog in an unrelated test does not mount those fields. Changes to the shared dialog, draft lifecycle or fixtures still follow their consumers. Read the printed plan when the affected behavior has a specific input or interaction.

For a responsive editor, resize one live session when the same state remains mounted. Keep layout assertions and screenshots at both sizes and submit the edit once. Use independent starts for breakpoint-specific initialization and for Inspector forms that unmount when switching layouts.

Look for the behavior and its refusal in existing tests before writing a new one. Put the assertion at the first layer that can prove it.

| Question | Cheapest reliable check |
| --- | --- |
| Does a value parse, a capture match or an edit roll back? | Table of inputs against the actual parser, model or Core reducer. Start from a known valid value. |
| Does a job or command preserve authority, history and saved bytes? | Service integration with real relevant boundaries. Clone requests from one known original for rejection cases and assert zero effects. Give commits and races independent setups. |
| Does a component display the correct data or refuse a bad reply? | Render the real component in memory or exercise its validation model. Keep a browser example for the surrounding interaction. |
| Can the user type, drag, navigate, see the result and recover? | Playwright. Exercise reversible changes as named steps in one session and check reset between them. Keep unrelated state transitions isolated. |
| Does the installed app work with OS integration and audio? | Test the actual package on its own platform within authorized scope. |

For example, comparison fixtures cover malformed replies in fast schema and ownership checks. Browser checks cover each panel’s presentation and one shared rejection and recovery path. The browser also checks the unsent name, disabled merge, visible feedback and recovery. For Groove, the input table checks error boundaries and the browser corrects fields in place.

For a shared guard or component, cover the different decisions together and keep one wiring check per independent caller. Use combinations only when inputs interact. For instance, exercise all four merge outcomes on one property, then compare a divergent edit on each remaining property to check its base, Main and variant values. Keep separate cases for property-specific equality, missing values and independent mutations. A request with several invalid fields is adequate only when the assertion would detect **any one** of them being accepted.

When expanding a browser matrix, explain what distinct interaction each axis exercises. Compare case counts and representative timings using the usual run output. `npm run test:cost` lists expanded browser counts without a browser launch. Playwright reports wall time and cumulative case time for the heaviest files. Workers overlap, so cumulative seconds can exceed elapsed time. Vitest reports file, test and setup timing. Reuse existing results for the baseline. For a consolidation, compare the same scope by layer and in total. Count what actually ran inside parameter tables and loops. A change of runner or a shared session can save time without removing a scenario. Report those savings separately. A selection filter never reduces the suite. Avoid replaying a suite solely to measure it or counting focused passes as full runs.

For release tooling, `npm run focus -- tests/scripts/release-artifacts.test.mjs` runs a single synthetic suite without publishing a build. Use the named failure, a direct positive control and relevant changed callers after a repair. Preserve historical failures and the exact subject of every result.

## Review and commit literal paths

Inspect the patch and staged names for the selected files. Use explicit paths for staging and the local commit; never use git add ., git add -A or a root wildcard. Follow the project’s local commit authorization. For the example source edit:

```sh
git diff --check -- src/renderer/audio-clip-edits.ts tests/renderer/audio-clip-edits.test.ts
git add -- src/renderer/audio-clip-edits.ts tests/renderer/audio-clip-edits.test.ts
git diff --cached --name-only -- src/renderer/audio-clip-edits.ts tests/renderer/audio-clip-edits.test.ts
git diff --cached -- src/renderer/audio-clip-edits.ts tests/renderer/audio-clip-edits.test.ts
git commit -m 'Describe the resulting source behavior' -- src/renderer/audio-clip-edits.ts tests/renderer/audio-clip-edits.test.ts
```

Include the actual affected docs/other source files in that literal list. Verify the new commit and scoped clean status, then report what changed and exactly what you checked. Pushes, publication, merges, tags and release promotion need the user's go-ahead.

## Keep packages and acceptance separate

Read [DEVELOPMENT.md](DEVELOPMENT.md) before any package replacement. The immutable consumer app remains locked. Mac development has one reusable package slot shared across worktrees. It defaults to `~/Library/Caches/AIMuse/development`, and `git config aimuse.macDevelopmentSlot` moves it. An empty slot is valid and a source-only change need not fill it. Build a development package only for an actual development need, and retain its identity/evidence outside the replaceable app. Do not repin consumers or remove historical/user material to meet the slot limit.

Formal Computer Use testing is part of the pre-RC test. The developing agent runs the formal levels itself, with no subagents and no duplicate runs, and the user signs off. Recording, physical MIDI and third-party hosting remain deferred. Scripts such as test:e2e, verify:macos, package, make and release:windows include packaging, native or release work; read their current definitions and the applicable scope before choosing them. Focused source/headless checks and a local commit establish a development checkpoint, not package or release certification.
