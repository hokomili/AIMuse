# macOS development and acceptance

AIMuse supports a native macOS development lane for the DAW, deterministic media operations, CoreAudio, project interchange, Electron editor, and authenticated local MCP. AIMuse does not use macOS Keychain or any other persistent protected-secret backend.

## Canonical bootstrap and verification

Put Node 24 from `.nvmrc` on PATH (for example with `nvm install` and `nvm use`) and use plain npm, with a supported CMake/AppleClang toolchain. If npm might pick another Node, run it as `node scripts/npm-node24.mjs <npm args>` instead. Run `npm ci` only on a fresh checkout or after `package-lock.json` changes:

```sh
node --version
npm ci
npm run test:plan
```

For edits, use `npm run verify` with the relevant files. Pull requests use `verify:macos:affected` against the base commit. Manual dispatch runs the complete host-specific `verify:macos` lane. This runs the macOS preflight, portability check, TypeScript/ESLint, the Darwin Vitest partition, and native CTest. It is not a notarization or release certificate. `verify:all` runs typecheck, lint and platform Vitest. For a browser interaction, request `npm run test:ui -- <spec>:<line>` separately.

Run device, codec, Electron, or packaged-app gates from a real logged-in user session. If your environment blocks GUI or process inspection, run that step outside the sandbox. A filesystem-sandbox failure is not device, codec, window, signing, or package evidence.

## Native audio and architecture

The macOS native service builds extensionless `aimuse-audio`, `aimuse-plugin-scanner`, and `aimuse-plugin-bridge` binaries. The audio service uses the pinned miniaudio CoreAudio shared-device backend; exclusive mode is explicitly not claimed. Scanner/bridge binaries remain protocol/process shells until SDK-backed plug-in hosting is completed.

```sh
npm run native:configure
npm run native:build
npm run native:test
npm run macos:coreaudio-smoke
```

The CoreAudio smoke is bounded real-device evidence only. Physical device hot-plug, recording, physical MIDI, x64 hardware, universal per-slice runtime, full DSP/PDC, and SDK plug-in hosting remain separate gates. The pending AUD-03 native MIDI discovery candidate remains unchanged and must keep its exact bounded review identity until its own decision.

## Development package

Under the September 28 storage decision, use one reusable host-architecture app, `AIMuse-darwin-<arch>/AIMuse.app`, in the development slot, shared across worktrees and separate from the immutable consumer lock. The slot defaults to `~/Library/Caches/AIMuse/development`; `git config aimuse.macDevelopmentSlot <absolute directory outside the checkout>` moves it for the repository and its worktrees. An empty slot is valid. Stop its owned sessions before replacement; do not create dated development copies or archives. The normal output/architecture guards reject alternatives; formal pre-RC packages retain their explicitly isolated evidence roots. See [DEVELOPMENT.md](DEVELOPMENT.md).

Formal Computer Use testing is part of the pre-RC test, which the developing agent runs itself, with no subagents and no duplicate runs. Focused maintainer checks are allowed at any time.

`npm run package` builds the native assets for the requested architecture, copies them into the app, removes unused macOS privacy strings, flips the hardened Electron fuse set, and signs the bundle. Without `AIMUSE_MACOS_SIGN_IDENTITY` the package is ad-hoc development evidence and enables the development-only library-validation exception Electron needs. With an explicit identity it uses the stricter entitlement files. The current entitlements contain Electron JIT requirements and app audio-input permission only; they contain no Keychain access group or protected-storage entitlement.

The package verifier requires the expected architecture, bundle identity, static `LSUIElement` background bootstrap, ASAR integrity, native resources, signature structure, and fuse values. `EnableCookieEncryption` is intentionally disabled because AIMuse has no persistent browser-secret contract. The other hardened fuses remain fail-closed, including no RunAsNode, NODE_OPTIONS, inspector arguments, external app loading, or ASAR-integrity bypass.

Developer ID signing, Apple notarization, stapling, Gatekeeper acceptance, archive/update/rollback, and a fresh formal Level 3 run remain release work. Environment-provided Apple credentials are used only by the ordinary packaging/notarization tooling when that separately authorized release workflow is run; AIMuse itself does not store them.

## MCP lifecycle

Each engine start creates and rotates a fresh 32-byte bearer. Closing the listener clears it. GUI and headless modes publish the same atomic user-private PID/instance/profile-bound run-state for the AIMuse stdio bridge. The editor displays only a static one-time launcher with the stable target profile; it cannot reveal the bearer/direct URL, supply Chromium `--user-data-dir`, or edit an agent-client configuration file. The entry disables hardware acceleration and calls macOS `setActivationPolicy("prohibited")` before validation, derives a deterministic owner-private sibling, rejects canonical/filesystem aliases and link-like components, revalidates both identities around `app.setPath`, and exits explicitly without engine-profile fallback on an unsafe request. The packaged app is statically a UIElement; the primary promotes to a regular app only inside serialized editor admission, hides the Dock and restores prohibited activation after the last editor closes, and treats an ordinary `activate` event as reveal-only or immediate background restoration rather than window authority. The configured bridge privately authenticates, repairs same-session notification-stream loss on the next message, cleans late initialization on close, and reinitializes after restart without per-launch user action or protected-secret storage. Fresh arm64 packages passed exact-bridge process/alias and static-client headless checks; the later exact-envelope package also passed native non-show activation, bound attach/detach/reattach, terminal quit, and ordinary interactive startup.

A formal QA controller may still explicitly request an absolute `--write-mcp-connection` path. That caller-owned run file declares `authorityLifetime: "engine"`, stays inside the owner-private/redacted test boundary, and is not product client setup. No Keychain, DPAPI, libsecret, Electron `safeStorage`, provisioning command, storage migration, or protected-storage addon exists in the installed application.

## Evidence and claims

Historical exact-subject macOS Level 2 results remain evidence only for the bytes they certified. They do not certify later source or packages. A locally prepared ad-hoc package with its own immutable verifier, exact installed bridge, device-free native protocol and stdio-client headless evidence is still not a formal Level 2/3 result.

The later presentation lifecycle used one Computer Use-visible packaged editor and observed the exact packaged CoreAudio helper connected in shared mode; it did not exercise playback/recording quality, microphone input, physical MIDI, hot-plug, or device fault recovery. Real signing identity, Gatekeeper, notarization, stapling, updater and distribution paths remain unexercised. The earlier device-free headless engine used the exact packaged ASAR in a separate copy whose audio helper was non-executable and whose ad-hoc envelope was refreshed; the exact relocated package itself supplied the bridge and alias-negative evidence.
