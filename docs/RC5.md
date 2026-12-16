# AIMuse 0.1.0-rc.5

RC5 fixes the error dialog that could appear when PowerShell or another reader closed the CLI output pipe early. A closed reader now ends the command with exit code 141 and one diagnostic on standard error. No later queued request runs. To consume a complete result, capture all output before selecting a line. Inspect the project after an interrupted write.

## Downloads

Download the ZIP for your platform and `SHA256SUMS.txt` from the same GitHub prerelease. Compare the exact filename and SHA-256 before extraction. If the digest differs, stop.

- **Windows 11 x64** gets a portable ZIP only. Run `Get-FileHash -Algorithm SHA256 .\AIMuse*.zip`. The app is unsigned. Windows may show an unknown-publisher warning. The checksum verifies integrity and does not identify a publisher. Extract the entire ZIP to a fresh folder and open `AIMuse.exe`. Keep earlier installations separate.
- **macOS on Apple silicon** gets a Developer ID signed and notarized app. Run `shasum -a 256 AIMuse*.zip`. Extract the archive and open `AIMuse.app`.

The [RC4 project and editor notes](RC4.md) still apply. The project format, audio engine, export permissions and live CLI and MCP interfaces are unchanged. Preserve the previous lock and use copies of projects when testing an upgrade. Check `aimuse --project . --where` before starting work. Use `--overwrite` only for intentional export replacement.

## Verifying the fix

Use the [formal runner](TESTING.md) with Level 3 and `--scope public-prerelease-rc5`. Bind each host's original RC4 verification to the baseline case. Compare the public parent, the previously tested CLI and test blobs, package metadata, the exact Vite 7.3.8 development dependency patch and allowed release-file delta before building and during independent verification. Retain RC4 editor, audio and performance results and the focused source pipe tests as prior evidence only.

Run the 12 declared stages on each host. Use the Mac signing and notary options or the explicitly approved Windows `--windows-policy unsigned-with-checksums`. Keep source checks, native helper testing, packaged Electron smoke, dependency audits, frozen ZIP content verification and the focused release-control tests. No installer is produced or tested.

On each new build check complete output, real early close, no uncaught error or queued mutation, isolated native and MCP behavior, archive extraction, distribution identity and rollback. Stop the isolated session, confirm cleanup and verify the package again. A platform pass covers only this patch on its named subject. Publish together after both pass and the user authorizes release. Verify launchers separately after switching each lock.
