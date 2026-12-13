# AIMuse 0.1.0-rc.4

The target is a joint prerelease for macOS arm64 and Windows 11 x64. The version in the source identifies a candidate. Use the GitHub prerelease and its checksums for published downloads.

## Downloads and trust

The Mac build requires a Developer ID signature and a stapled notarization ticket. **The Windows build is unsigned.** Windows may show an unknown-publisher warning. Download only from the project's GitHub release and compare the SHA-256 hash of each download with the matching published checksum. A checksum confirms file integrity and cannot establish publisher identity. If a hash differs, do not run the file.

On Windows, run `Get-FileHash -Algorithm SHA256 .\AIMuse-Setup.exe` in the download folder. On Mac, use `shasum -a 256` with the downloaded ZIP path. Keep an untouched backup of the project when testing upgrades.

## Project exports

Use `aimuse --project DIR --where` to see the selected output folder. Project launches default to `output/aimuse` under the project. Use `--overwrite` to replace an export in this folder. In a CLI stream supply `"overwrite":true`. Native project saves and writes elsewhere require separate permission. The [CLI guide](CLI.md#project-exports) covers standalone and live sessions and how to designate another output subfolder.

## Making and revising music

- **People** can draw and resize notes in a larger piano roll, search commands with ⌘K or Ctrl+K, and switch between light and dark themes. **Starters** shows the actual notes and layers before insertion.
- **Command line** users can [compose, inspect, save and render](CLI.md) offline or [edit the open project](CLI.md#edit-the-running-app) through `--live` with MCP disabled. The new source includes an `--cli` entry point. The existing RC1 app does not include this interface.
- **Agents** can search tools and presets, request pages of track or clip details, and submit a multi-part score in beats. Use the new project's `createdProjectId` explicitly. An attached editor keeps its current tab and transport while an agent creates and edits a different project. Opening a file or explicitly activating a tab can still change focus.
- **Shared starters** include piano, drums, three short synth cues, and two matching 16-beat game loops. Each insertion is one undoable edit. WAV deliverables render the full mix in their time range. Place unrelated sounds outside that range and allow room for release tails.
- **Audible comparisons** are opt-in with `project_apply`. A short WAV is returned in each MCP audio block. Some clients display only the text summary. Check edit status separately from preview availability. See [agent examples](MCP.md#start-a-cue-and-revise-it-by-ear).

## Compatibility and limits

Keep a copy of existing projects before editing in a prerelease. To roll back, reopen an untouched copy with the previous application. Never run different versions against the same live profile or project at once.

The CLI is the default for agent work. Headless launches use the private CLI connection. Add `--with-mcp` for clients requiring MCP. The twelve public MCP tools remain available. Clients that looked up nested operations through `tools/list` should request `aimuse_help` with topic `operation-schemas` and the desired `operationKind`. The project file format remains unchanged by the starter and preview features. A preview adds no asset or undo entry.

Sound comes from the workstation's instruments and imported audio. There is no generation provider. Hardware MIDI input, recording and live third-party plug-in hosting remain outside this prerelease. Loop boundaries are checked digitally. Listen to transitions in the target game.

## Candidate and publication

This candidate is separate from the [October internal RC2 scope](RELEASE_SCOPE.md). Old results do not transfer. Use the [release checks](RELEASE_GATES.md) on each platform and retain the exact build identities. Verify the changed workflows on each packaged app, including active-tab preservation, a guarded phrase edit, audio feedback, save/reopen, and a loop and variation export. The [formal regression procedure](TESTING.md#level-overview) covers the app and agent interface together. Public binaries also require their platform distribution checks and user sign-off. Publish both platforms together. When a project moves to RC4, keep its previous lock and an untouched project copy for rollback.


## Building the prerelease

Use the [protected run procedure](testing/INTERNAL_RC_FORMAL.md) for declaration, automation, case evidence, package freezing and cleanup. Select Level 3 with `--scope public-prerelease-rc4` on each host. Use the same clean source commit for both. The RC4 scope preserves the full base stages, platform artifact sets and RC-A through RC-F checks. Use these additional declaration options only for this version.

| Host | Required inputs |
| --- | --- |
| macOS arm64 | `--mac-identity` with the full Developer ID Application certificate name, `--notary-profile` with the saved profile name and `--notary-keychain` with the absolute login Keychain path. Never put passwords in the options or environment. |
| Windows x64 | `--windows-policy unsigned-with-checksums`. Set `CC` and `CXX` to the x64 MSVC compiler, `AIMUSE_MSBUILD` to MSBuild.exe, and `AIMUSE_WINDOWS_RC` to the x64 rc.exe in the versioned SDK bin folder. The declaration records compiler, SDK and build tool files. |

Run one witnessed workflow on the declared inputs. Use `npm run test:level3:auto` on Mac and `npm run release:windows` on Windows. The Windows entry point enforces the declared public scope. Verify the results against the original hashes. Preserve unaffected evidence and use the [focused release follow-up](TESTING.md#focused-release-follow-up) for corrected test fixtures. The workflow checks that Forge can archive a frozen build before starting costly work. Typecheck and lint run first. Packaged Electron smoke remains mandatory. After archive verification, the thirteenth and final stage `verify-tests` runs the complete platform Vitest suite. Standalone browser checks are optional on both hosts. Preserve older 14-stage attempts under their original contract, including failures and interruptions. The [testing guide](TESTING.md#suite-cost-and-failure-recovery) explains timing and recovery. Signing and notarization happen during Mac packaging. Apple’s identity lookup, signing, notarization and stapling commands inherit the login Keychain session. The three versioned launchers in `scripts/apple-signing` apply only during that stage. npm, Forge, other stages and the app keep the isolated home directory. A signing error stops packaging before notarization. The frozen build must pass Gatekeeper and signature checks after packaging, E2E and archive creation. Generate the ZIP and Windows installer artifacts from that frozen build.

On Windows, check that the packaged CLI answers a stream request before the caller closes the pipe. Test the installer on a disposable machine. Check that maintenance exits without starting the editor. Launch the installed app, verify its files, then quit. Run the registered uninstaller from a fresh shell outside the install directory. After a bounded wait, verify that the processes, installed application files and registration are gone. Keep evidence of any residual files.

Use the exact ordered case IDs in the declaration, including RC-F-03 on Windows. For RC-F-03, use the frozen Windows build and a disposable profile. With permission, verify WASAPI shared playback for at least 180 ms and listen. Quit with preview work in flight. Confirm graceful exit without force, no surviving app or helper, and no recreation of the run-owned playback directory during a two-second quiet window after moving it aside. Preserve the moved directory and the observations. Historical AUD-02 fixtures and recordings cannot satisfy this case.

The Windows NuGet payload must match every frozen app file. It also contains exactly two installer helpers. Verify the updater against the installed dependency inventory. The verifier reproduces [Squirrel's resource-copy step](https://github.com/Squirrel/Squirrel.Windows/blob/develop/src/Update/Program.cs#L568-L580) for each frozen executable. It checks both vendor hashes and the application identity, copies the template into a fresh private directory and runs `WriteZipToSetup.exe --copy-stub-resources <packaged-AIMuse.exe> <private-copy>`. The archive must contain the exact resulting launcher by size and SHA-256. Build resources can change this digest. Never use a previous build or the archive itself as the reference. Neither helper belongs in the ZIP.

Before the two final cleanup cases, retain separate evidence for each of these additional cases.

| Case | Required outcome |
| --- | --- |
| RC4-studio-and-score | Draw and resize notes, undo, switch themes, find a command and insert a starter. Create and edit a background project through MCP while preserving the current tab and transport. Use the packaged CLI in standalone and live modes to export twice in one project, check isolation against a second project and confirm refusal outside the grant. Check score discovery, a guarded transform, a stale edit refusal, preview comparison and save/reopen. |
| RC4-loop-and-variations | Reopen and edit the paired loops and a multi-variation cue. Export, verify boundaries and audio, and obtain the user's listening decision for changed sound. |
| RC4-distribution-and-rollback | Verify the downloaded-format archive, contents, licenses, checksums, launch, upgrade and rollback in isolation. Verify Mac Gatekeeper, signature and stapling after relocation. Verify the unsigned Windows disclosure and installed payload. Open an RC1 project copy with RC4 and reopen the untouched backup with RC1. Preserve the user's original project and profile. |

The schema-3 certification kind is `aimuse-prerelease-platform-certification` with `PRERELEASE_PLATFORM_PASS`. A pass applies only to its declared platform. Require matching source identities, both platform results, the user's sign-off and the full checksums before publishing the joint prerelease. Stable 1.0 remains a separate decision.
