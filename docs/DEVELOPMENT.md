# Development packages and locked consumers

Development is kept apart from the app that other projects use to make their assets. The how-to for builds, checks and releases is in the project guide outside this repository (`../AGENTS.md`, `../docs/WORKFLOW.md`).

## The locked consumer app

- Consumers use a locked app. Development never repins them and never points a consumer at a development build.
- The current lock and its path are recorded in the project guide outside this repository (`../AGENTS.md`, `../docs/WORKFLOW.md`).
- Never change, move or delete the locked app, its profiles or its sessions.
- Promoting a new lock is the user's decision.

## One Mac development slot

On the Mac, `npm run package` builds one app, `AIMuse-darwin-<host-arch>/AIMuse.app`, into the development slot. There is exactly one slot. Every worktree of the repository shares it, and it is never a consumer default.

- The slot defaults to `~/Library/Caches/AIMuse/development`. To move it, for example onto an external drive, set it once for the repository:

  ```sh
  git config aimuse.macDevelopmentSlot "<absolute directory outside the checkout>"
  ```

  Worktrees share this setting. Packaging refuses a relative path or a path inside the checkout.
- The slot holds only the host architecture. A new build replaces the app in place. An empty slot is fine; build only when there is a reason, such as something to look at or test.
- Before replacing the app, quit any running copy of it.
- Packaging refuses any other `AIMUSE_FORGE_OUT_DIR`, another architecture and a slot path that passes through a symlink. Don't work around these guards.
- `npm run make` (installers and ZIP) is refused on the Mac outside a formal run. Ordinary development uses the unpacked app.
- Packages are signed ad hoc. `forge.config.ts` turns on Developer ID signing and notarization when the `AIMUSE_MACOS_SIGN_IDENTITY` and Apple ID variables are set; don't set them without the user.
- Keep evidence and identity records outside the replaceable app. Don't keep dated copies, archives or a backup of the Electron runtime, and never remove evidence or user material to make room.

A formal run is the one exception to the single slot. It packages once into its own protected root under `test-results/luna-high/<run>/` (a historical folder name); see [TESTING.md](TESTING.md). Windows output is unchanged: `out\AIMuse-win32-x64` unless `AIMUSE_FORGE_OUT_DIR` says otherwise.

## External Xcode paths

Make's compiler probe can split an Xcode path that contains spaces. Set `AIMUSE_NINJA` to an absolute Ninja executable before `npm run native:build`, so the native build uses Ninja instead.
