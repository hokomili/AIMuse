# AIMuse

AIMuse is a desktop music and sound design workstation. Work in the editor, compose and render from the [command line](docs/CLI.md), or share the current project with a live CLI or MCP client. The engine owns playback, rendering, files, history and human edit locks. External agents supply the musical ideas.

`0.1.0-rc.5` targets Apple silicon Macs and Windows 11 x64. Both downloads are ZIPs. The Windows portable build is unsigned and may show an unknown-publisher warning. Verify the published SHA-256 checksums before extraction. See the [prerelease notes](docs/RC5.md) for usage and compatibility.

## Start making music

- **In the editor** choose **New song → Draw notes**. Click for one grid step or drag for a longer note. Escape cancels before release. Choose **Select** for a marquee, or **Add note** for precise numbers. Maximize the lower editor to see bar numbers and pitch names.
- **For a starting arrangement** open **Starters**, pick a pattern, choose a position and select **Insert starter**. Each part stays editable. The sun or moon in the title bar switches themes. Press **⌘K** or **Ctrl+K** to add another part, open the mixer, find a device panel, inspect agent jobs or reach export.
- **For sound design** choose **New SFX project**. Try **Starters → Crystal pickup** to create an editable synth cue with WAV variations, or import a sound and set its range yourself.
- **Agents use the [CLI](docs/CLI.md) by default.** Check `aimuse --where`, then use `aimuse --project "/path/to/project" stream` for project work or `aimuse --personal stream` for personal work. Substitute `tools` for `stream` to list commands. From source use Node 24 and `npm run -s cli -- --where`.
- **For the user's open project** use `aimuse --personal --live stream`. Read `status` first and keep that stream for edits, undo and jobs. Inspect uncertain edits before retrying.
- **For [MCP compatibility](docs/MCP.md)** use **Agents → Connect an external agent** when requested or required by a client. Keep earlier locks for rollback and historical work.

## Work on AIMuse

Read the [contributor workflow](docs/CONTRIBUTING.md). The local maintainer guide and historical links into `test-results/` are outside this repository. Use Node 24. Preview affected checks with `npm run test:plan`, run them with `npm test`, or include static and native checks with `npm run verify`. Finish changes with focused evidence, for example `npm run focus -- tests/main/mcp-host.test.ts "musical score"`. Only a release task needs the [formal procedure](docs/TESTING.md).

The development source includes the new editor, standalone CLI and MCP workflows. Existing consumers still use the immutable RC1 package. The [internal RC2 scope](docs/RELEASE_SCOPE.md) and its [preparation matrix](docs/RC2_PREPARATION_MATRIX.md) describe a separate release effort. No new release is certified.

## What works now

- Canonical Zod-validated project model, granular transactions, revisions, inverse operations, referential-integrity checks, idempotency, recovery journal, trace replay, checkpoints, variants, locks, and actor-scoped undo/redo.
- A one-time, no-secret stdio setup for external MCP clients backed by authenticated loopback MCP with 12 tool-first contracts (including model-callable help), owner-scoped job resources, state subscriptions, a reservation-safe 32-session cap, approval jobs, and headless/editor attachment lifecycle. Configured clients automatically follow fresh engine authority across restarts.
- Song and SFX editor surfaces with arrangement, media browser, inspector/activity/jobs/agents, lower editing dock, mixer controls, and SFX deliverable controls.
- Controlled audio/MIDI import, MIDI export, deterministic WAV/master/stem/audition rendering, SFX variation batches, DAWproject interchange reports, working folders, and ZIP64 portable packs.
- Bundled GeneralUser GS SoundFont instruments and drum kits, imported SF2 libraries, and persisted preset selection shared by preview and export.
- A C++20 service protocol, two-phase graph prepare/commit, deterministic DSP kernels, isolated scanner/bridge process shells, crash degradation behavior, and staged native executables.
- Pinned-miniaudio WASAPI shared playback with worker-rendered, background-prewarmed revision previews; play/pause/stop/exact seek/loop are native, ordinary edits preserve playback position, and ruler dragging scrubs continuously without blocking the Electron UI.
- Hardened packaged Electron build with an exact-build UI/MCP end-to-end test.

## Build on Windows 11 x64

Requirements:

- Node.js 24.x. `.nvmrc` is authoritative and scripts fail early on other majors.
- npm 11.x.
- Visual Studio 2022 or 2026 with Desktop development with C++, CMake and the Windows SDK C++/WinRT projection. The September 22 Windows owner build used the installed 2026 toolchain.
- Network access on the first native build, or a pre-populated CMake FetchContent cache, for the pinned miniaudio revision.

```powershell
node scripts/npm-node24.mjs ci
node scripts/npm-node24.mjs run package
```

Ordinary Windows packages go to `out\AIMuse-win32-x64`. The [development package guide](docs/DEVELOPMENT.md) describes the single Mac slot and consumer lock. [Formal verification](docs/TESTING.md) has separate package ownership, identity and evidence rules.

## Prepare on macOS

Use Node 24 and npm 11. Install with `npm ci` on a fresh checkout or after a lockfile change. Use the [focused development loop](docs/CONTRIBUTING.md#finish-a-change) and consult [macOS development](docs/MACOS_DEVELOPMENT.md) for native prerequisites. Packaging requires a development need. Native device checks, desktop control, distribution signing and notarization have separate scope.

## Lifecycle

```powershell
.\out\AIMuse-win32-x64\AIMuse.exe
.\out\AIMuse-win32-x64\AIMuse.exe --headless
.\out\AIMuse-win32-x64\AIMuse.exe --quit-engine
```

A headless launch accepts direct CLI connections by default. Use `--with-mcp` when a client needs the bridge. A normal graphical launch supports both. The release harness explicitly requests MCP credentials where required.

RC4 and RC5 support [project export folders](docs/CLI.md#project-exports). Run `aimuse --project . --where` to find the export directory. Use `--overwrite` to replace an export there.

Autonomous bootstrap can additionally use repeatable `--trust-folder=C:\absolute\folder` flags and `--authority-policy=C:\absolute\policy.json`. Use **Agents → Connect an external agent** once to copy the selected client's static stdio launcher settings. Those settings contain no bearer or per-launch value and pass only the intended engine profile; they never supply Chromium `--user-data-dir`. The AIMuse entry derives a deterministic sibling, creates only its final directory, rejects link/reparse/case aliases through canonical path and filesystem identity checks, and revalidates it around `app.setPath`, so accepted state cannot share the GUI/headless profile; macOS bridge activation is prohibited before validation and an unsafe entry exits immediately. The bridge can wait for the app, privately discovers the current PID/instance-bound engine authority, recovers a failed notification stream on the next client message, and reconnects automatically after GUI or headless restarts. No client-config rewrite, settings visit, password, Keychain, DPAPI, libsecret, Electron `safeStorage`, or other persistent protected-secret backend participates. AIMuse never edits third-party client configuration. A fresh relocated arm64 development package passed a real stdio-client headless lifecycle with static configuration, simultaneous clients, long idle, death and graceful restarts, stale-use rejection, private-state checks, exact-package alias refusal and zero survivors. A later fresh package also passed native macOS presentation: `--headless` stays out of Dock/app-switcher presentation through ordinary reopen, an exact profile-bound show attaches one editor, close detaches back to background operation, reattach succeeds, and terminal quit leaves no job-owned app/helper/native process. Ordinary interactive launch still opens one foreground editor. Real playback/recording quality, changed-byte non-macOS packages and distribution acceptance remain open.

On macOS, invoke the packaged executable inside the app bundle when passing lifecycle flags. These examples use the default slot; if `aimuse.macDevelopmentSlot` is set, use that directory instead:

```sh
"$HOME/Library/Caches/AIMuse/development/AIMuse-darwin-arm64/AIMuse.app/Contents/MacOS/AIMuse"
"$HOME/Library/Caches/AIMuse/development/AIMuse-darwin-arm64/AIMuse.app/Contents/MacOS/AIMuse" --headless
"$HOME/Library/Caches/AIMuse/development/AIMuse-darwin-arm64/AIMuse.app/Contents/MacOS/AIMuse" --quit-engine
```

## Documentation

- [Contributor workflow and focused development recipes](docs/CONTRIBUTING.md)
- [Troubleshooting source checks and editor behavior](docs/TROUBLESHOOTING.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Agent CLI and profiles](docs/CLI.md)
- [MCP compatibility](docs/MCP.md)
- [Authority and approvals](docs/AUTHORITY.md)
- [Feature and parity tracker](docs/FEATURE_TRACKER.md)
- [Human/agent parity audit](docs/PARITY_AUDIT.md)
- [AIDraw-style three-level testing workflow](docs/TESTING.md)
- [QA and release gates](docs/RELEASE_GATES.md)
- [Release checklist](docs/RELEASE_CHECKLIST.md)
- [Initial Git snapshot boundary](docs/INITIAL_COMMIT.md)
- [macOS development structure](docs/MACOS_DEVELOPMENT.md)
- [macOS acceptance gate matrix](docs/MACOS_GATE_MATRIX.md)
- [Security policy](SECURITY.md)
- [Third-party and licensing status](THIRD_PARTY_NOTICES.md)

### Audio rendering contract

See [supported audio rendering](docs/AUDIO_RENDERING.md) for the current synth/effect subset, WAV resampling, routing, stem/master behavior and loop checks. Public `aimuse_help` composition and operation-schemas topics provide complete authoring payloads; rendering help makes unsupported DSP explicit before export.
