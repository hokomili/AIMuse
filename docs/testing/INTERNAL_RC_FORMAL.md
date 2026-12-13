# Formal internal-agent RC2 protocol

This is the executable `internal-agent-rc2` specialization of Level 3 for frozen [RC-A–F](../RELEASE_SCOPE.md). The agent that develops the change runs it, following the [run protocol](../TESTING.md), and the user signs off. A prerequisite correction creates a fresh declaration and package and keeps the blocked preflight as evidence. Synthetic harness checks are not this run.

Levels 1/2 retain schema 2 and their existing commands, cases and verdicts. Scoped Level 3 uses schema 3 for declared inputs, automation observations, automated verification, level certification and final verification. The contract, individual command receipts, run lease and package-subject formats retain their existing versions. No unrestricted stable-v1 Level 3 runner or public-distribution approval is implemented by this command.

## Prerequisites and platform boundary

Use a clean, committed manifest-authorized source checkout at the exact corrected commit, Node 24, its declared npm CLI and lock-consistent dependencies, the declared native compiler/CMake/CTest and platform support tools, and a clean pinned miniaudio checkout. Source capture, tool/runtime inventories, empty npm configs, isolated home/cache/temp, `.vite` freshness, owner-private root/ACL and disjoint Playwright rules remain as in [TESTING.md](../TESTING.md). Retire only confirmed generated staging under the authorized procedure; preserve earlier attempts and all user data. A failed prerequisite is a blocker, not permission to bypass an inventory or use ambient package bytes.

The only supported selections are `darwin-arm64` and `win32-x64`, derived from the actual execution host and target architecture. Both are mandatory for overall internal RC readiness. Each needs its own fresh declaration, source-bound formal package, automated verification, native/MCP observations and final certificate. Run them one at a time from the same corrected commit, each host using its own checkout of it; a path copied from another host does not establish the source. Windows native input, ACL, witness and listening admission must actually work. A Mac result cannot qualify Windows. Linux, x64 Mac hardware and universal slices remain unqualified.

The predeclared selection fixes scope/version, platform/architecture, both required platforms, ordered cases, exact artifact kinds and excluded scope. It cannot be edited after execution. Missing or changed choices fail closed.

Formal output stays below the new run's `package-output/`; it never replaces the normal development-slot app or locked consumer. A pre-existing prepared app is supporting preflight evidence, not the required post-package subject for changed harness bytes. Formal packages are the one exception to the single development slot in [DEVELOPMENT.md](../DEVELOPMENT.md).

## Declaration and automation

Create the fresh owner-private formal root and disjoint Playwright root according to the platform setup in TESTING, plus a fresh protected execution-temp directory outside the checkout. With Node 24 selected and all paths absolute, invoke the declaration with these additional Level 3 arguments (each placeholder must be replaced):

```text
node scripts/release-inputs.mjs --level 3 --scope internal-agent-rc2 --formal-run-root <formal-root> --forge-out-dir <formal-root>/package-output --playwright-output-dir <workspace>/test-results/playwright/<unique-run> --package-subject-manifest <formal-root>/package-subject.json --manifest <formal-root>/declared-release-inputs.json --npm-cli <absolute-npm-cli.js> --miniaudio-source <absolute-clean-pinned-miniaudio-checkout> --execution-temp-dir <absolute-fresh-protected-temp>
```

Use native Windows absolute path separators when running PowerShell. The existing PowerShell declaration example in TESTING applies with `--level 3 --scope internal-agent-rc2` replacing `--level 1`. Level 3 additionally declares the actual `zip` tool on macOS or `powershell.exe` on Windows; maker code and bundled tools are inside the inventoried dependency tree.

Set all six bindings to the declaration's exact values, retaining its emitted SHA-256:

| Environment key | Value |
| --- | --- |
| `AIMUSE_FORMAL_RUN_ROOT` | `<formal-root>` |
| `AIMUSE_FORGE_OUT_DIR` | `<formal-root>/package-output` |
| `AIMUSE_PLAYWRIGHT_E2E_OUTPUT_DIR` | `<workspace>/test-results/playwright/<unique-run>` |
| `AIMUSE_PACKAGE_SUBJECT_MANIFEST` | `<formal-root>/package-subject.json` |
| `AIMUSE_RELEASE_INPUTS_MANIFEST` | `<formal-root>/declared-release-inputs.json` |
| `AIMUSE_RELEASE_INPUTS_SHA256` | exact emitted input digest |

Run once, preserving the real exit code and raw output in `<formal-root>/automation.log` with the `pipefail`/PowerShell procedure in TESTING:

```sh
node scripts/npm-node24.mjs run test:level3:auto
```

The command uses `formal-package-workflow.mjs --level=3`, not `release:windows`. The latter remains an ordinary packaging convenience and produces no formal certificate. Level 3 runs every base and Level 2 stage, then separately witnesses `runtime-dependency-audit`, `complete-dependency-audit`, `scoped-performance-automation`, `release-artifacts-from-frozen-package` and `verify-package-after-release-artifacts`. Every termination must be exit 0 / signal null; missing, reordered, altered or failed receipts block the automated verifier. The producer stores `acceptanceVerdict: null` throughout.

Packaging occurs once. Before the first post-package stage the workflow exclusively publishes `package-subject.json` and `package-content.json`. The latter inventories the entire app tree, including modes, directories, symlink targets, every runtime/resource file and SoundFont/license bytes, bound to the selected scope and package subject. It must remain unchanged through testing and cleanup. The independently reproduced bank bytes must also equal `build/soundfonts/manifest.json` source pins.

For the separate [public RC4 scope](../RC4.md), `verify:source` runs static checks. The last witnessed stage runs platform Vitest after archive verification. Standalone renderer tests are optional on both platforms. The packaged Electron smoke check remains required. The archive verifier checks the Windows updater against the declared dependency inventory and the launcher against its independently reproduced pin. Internal RC2 preserves its original stages.

The artifact stage consumes this frozen app through Forge `api.make({skipPackage:true})`; it verifies package and complete content both before and after making. It refuses an existing make directory. There is exactly one artifact per mandatory kind:

| Platform | Mandatory artifacts |
| --- | --- |
| macOS arm64 | ZIP |
| Windows x64 | setup EXE, full nupkg, RELEASES, ZIP |

`release-artifacts/manifest.json` binds scope, package subject, complete content manifest, platform/architecture and every artifact's path/byte count/SHA-256. The exact companion paths are `release-artifacts/SHA256SUMS.txt` and `release-artifacts/LICENSE_OBSERVATIONS.json`. The independent verifier reproduces the complete make file set and checksums; streams every frozen file and symlink target from ZIP/nupkg without extraction; rejects missing, changed, additional or unsafe app payloads; checks Windows RELEASES against the exact nupkg SHA-1/name/length; and reproduces license observations from the source-pinned lock and installed metadata. License observations, including UNKNOWN values, are evidence for case review, not legal or distribution approval. Setup/install behavior still requires native Windows case RC-F-03.

## Automated verification and the native/MCP run

Pin the actual witness/verifier/certifier bytes independently and require their declared control hashes to agree. After automation invoke the automated verifier with the emitted input/observation digests:

```sh
node scripts/release-evidence-verifier.mjs \
  --workspace <workspace> --formal-run-root <formal-root> \
  --observations <formal-root>/automation-observations.json \
  --expected-observations-sha256 <observation-sha256> \
  --declared-inputs <formal-root>/declared-release-inputs.json \
  --expected-declared-inputs-sha256 <input-sha256> \
  --expected-verifier-sha256 <caller-pinned-verifier-sha256> \
  --expected-witness-sha256 <caller-pinned-witness-sha256> \
  --output <formal-root>/independent-automated-verification.json
```

In PowerShell use its documented continuation syntax or put the same arguments on one line. Only `AUTOMATED_GATES_PASS` with `PENDING_INDEPENDENT_MCP_AND_COMPUTER_USE` (a historical name; the agent running the level does these cases) lets the run continue; it is not RC acceptance. Record the exact subject/verification identities and isolated planned profile/connection/session paths. Launch and show the package with `qa-session` (outside the sandbox if your environment blocks GUI launch), pass the `qa-session status` admission, then use native Computer Use and isolated public MCP for both directions. Never substitute Playwright/DOM/preload IPC or globally registered MCP. Keep a single pending approval globally, disposable run-owned projects and every secret/redaction rule.

## Mandatory cases

All rows apply to each platform, except RC-F-03 is additionally mandatory on Windows. Each case needs a path-and-content-exclusive review artifact covering the entire row, with exact identities, steps, expected/actual observations and retained failures. A generic assertion file or automated receipt does not prove native observations. Unavailable mandatory listening, native input, installation or other evidence blocks its case; no skip or exclusion can pass it.

| Ordered case | Required observations |
| --- | --- |
| `automation-independent-verification` | Exact declaration, separate witnessed stages, full content/artifact verification and independent caller-held hashes; no producer acceptance. |
| `RC-A-01` | Actual named installed-client static secret-free setup, wait-before-engine, twelve-tool/help discovery, authentication and useful prerequisite errors; unchanged client config. |
| `RC-A-02` | Restart/reconnect, fresh bearer/session rejection, every-route/stop handling, session ownership/capacity and notification recovery; no automatic replay. |
| `RC-A-03` | Native GUI/headless/show/detach/reattach/quit lifecycle, target profile/instance and alias isolation, sandboxed renderer entity creation and retained UUID format. |
| `RC-B-01` | Supported MIDI/timing/arrangement/mixer/automation, piano roll/markers/sections/lyrics and SFX layers/deliverables/variants with built-in/SoundFont/verified WAV dependencies; exact musical data and both native UI→MCP and MCP→visible UI directions. |
| `RC-B-02` | Guarded stale/locked refusal without partial edits, bounded human drag/grace-lock sequence, two-actor attribution, idempotency/history/undo/redo, supported checkpoint/variant operations and public non-mutating trace_replay with unchanged canonical state and zero-apply audit receipt. |
| `RC-B-03` | Supported Song/SFX editing compatibility; unsupported operations refuse honestly; removed provider/generation/credential surfaces stay absent and legacy provenance stays passive. |
| `RC-C-01` | Shipped MCP resources/subscriptions plus canonical state/capability/media/job inspection, actual outputs/asset registration and job plus manifest warnings, including partial mixed SFX omissions. |
| `RC-C-02` | Serial stems/MIDI/DAWproject approvals through native Jobs; zero pending before each request, maximum one, resolve and await terminal before the next; owner-only visibility, disposable-root/overwrite authority and no undeclared I/O. |
| `RC-C-03` | Waiting/running cancellation, late effects, failed/uncertain completion and no retry/replay; non-WAV master/stem/batch refusals and retained partial files. |
| `RC-D-01` | Save/reopen/save-as and folder/pack/MIDI/DAWproject interchange within existing support preserve exact musical state, owned assets, journals/history/checkpoints and original bytes. |
| `RC-D-02` | Run-owned crash/interrupted-write recovery plus durable force-discard with a separate legitimate recovery control and truthful removal-failure handling. |
| `RC-D-03` | Missing/corrupt/truncated/future/oversized/traversal inputs fail closed with useful diagnostics and originals retained; no pre-existing data touched. |
| `RC-E-01` | Actual supported PCM WAV master/stem/SFX output, raw-vs-master semantics, explicit ranges/tails/loop/cue options and identified dependency hashes. |
| `RC-E-02` | Deterministic promised fixed-setting output/numerical comparisons and actual encoded measurement reports, with loudness/true-peak estimation limits stated. |
| `RC-E-03` | Real native shared-mode playback/listening and engine restart on the existing endpoint, separate from offline measurements; no system volume/device changes or physical-MIDI/recording claim. |
| `RC-F-01` | Clean exact source/version/branch, immutable executable/ASAR/helpers/full content/bank, architecture/signature/fuses, checksummed artifacts, dependency/license/security findings and original evidence. |
| `RC-F-02` | Scoped CSP/sandbox/IPC/corruption checks, keyboard/focus/accessibility and a ten-minute disposable supported edit/preview/export soak: zero lost commits, unhandled crashes or stuck jobs; retain peak RSS/latency measurements and limits. Verify the platform ZIP's portable unpack/launch/recovery/lifecycle. No broad reference-machine or eight-hour benchmark claim. |
| `credential-redaction-and-process-cleanup` | Isolated MCP close, `qa-session stop`, credential redaction and exact run-owned process exit, without querying/reopening the closed app or touching unrelated processes. |
| `post-stop-package-reverification` | Stable formal-root identity and fresh independent package/full-content/artifact verification after cleanup; no source or evidence drift. |
| `RC-F-03` (Windows only; last) | Actual current-source Windows build, owner-private ACLs, native/WASAPI shared playback/listening, named installed-client setup, clean disposable installer/portable launch/recovery/quit/uninstall; no historical RC1 substitution. |

## Certification and result

After the cases, stop the engine with `qa-session stop`, prove cleanup and publish the report plus exclusive `independent-internal-rc-certification.json`. Follow [LEVEL_CERTIFICATION_SCHEMA.md](LEVEL_CERTIFICATION_SCHEMA.md): schema 3, kind `aimuse-independent-internal-rc-platform-certification` (a historical name), overall `INTERNAL_RC_PLATFORM_PASS`, exact ordered cases, all PASS, no Blocker/P0/P1, empty coverage exceptions and complete cleanup. Bind scope/platform, package, complete-content, artifact-manifest, automated-result and report hashes. Failure or missing observation stays FAIL/BLOCKED; never manufacture a pass manifest.

Then run the pinned certifier:

```sh
node scripts/release-level-certifier.mjs \
  --workspace <workspace> --formal-run-root <formal-root> --level 3 \
  --observations <formal-root>/automation-observations.json \
  --expected-observations-sha256 <observation-sha256> \
  --declared-inputs <formal-root>/declared-release-inputs.json \
  --expected-declared-inputs-sha256 <input-sha256> \
  --automated-verification <formal-root>/independent-automated-verification.json \
  --expected-automated-verification-sha256 <automated-verification-sha256> \
  --certification <formal-root>/independent-internal-rc-certification.json \
  --expected-certification-sha256 <certification-sha256> \
  --report <formal-root>/report.md --expected-report-sha256 <report-sha256> \
  --expected-evidence-verifier-sha256 <caller-pinned-verifier-sha256> \
  --expected-witness-sha256 <caller-pinned-witness-sha256> \
  --expected-certifier-sha256 <caller-pinned-certifier-sha256> \
  --output <formal-root>/independent-internal-rc-platform-verification.json
```

It freshly derives the automated result, validates every case/report binding and rechecks the full package and artifacts after stop. The only successful schema-3 result is `independently-derived-internal-rc-platform-verification` / `INTERNAL_RC_PLATFORM_PASS`, carrying the complete scope selection. It never emits generic Level 3 PASS or cross-platform acceptance. There is no automatic aggregate certificate: keep both platform results at the same corrected source and report any missing platform to the user. Even both internal results do not earn full stable-v1, public signing/notarization/distribution, providers, recording, physical MIDI, SDK hosting, production compressed codecs or pitch-preserving stretch. Publication and consumer changes require their own scope.
