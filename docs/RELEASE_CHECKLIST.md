# AIMuse release checklist

Updated 2026-12-09. Current target: `0.1.0-rc.2` for internal project-agent use under [frozen RC-A–F](RELEASE_SCOPE.md). This checklist is a procedure, not a certificate or live build verdict; the exact completed source/candidate/readiness receipt is `test-results/internal-agent-rc2-20261025/report.md` in the effective checkout. Historical checkboxes/evidence do not transfer to this candidate.

## Preserved October25 preparation scope

- Mirror RC-A–F and explicit deferrals; maintain [the compact blocker/coverage matrix](RC2_PREPARATION_MATRIX.md). Do not select broad Partial rows as adjacent features.
- Close only reproducible frozen blockers with proportionate focused non-CU maintainer/integration checks. Preserve failures and recheck failed/affected behavior; do not replay an old broad campaign.
- Synchronize root/Core/lock metadata to rc.2, add a dated changelog and preserve compatibility and unrelated dependency pins; close actual dependency advisories under B04.
- Record installed dependency graph, exact audit/license/native/SoundFont observations and actionable limitations. No observation alone is security approval.
- Build one host-arm64 local candidate through the normal shared slot in [DEVELOPMENT.md](DEVELOPMENT.md), with necessary dependency/native compilation and read-only package/identity checks. Preserve locked consumers, profiles and original evidence; no extra dated app/archive or destructive cleanup.
- Retain exact committed Source/branch/version, package content/hash/architecture/signature/fuses/dependencies/native helpers, focused evidence and limitations outside the replaceable app.
- Supply [the unexecuted RC2 test brief](testing/INTERNAL_AGENT_RC2_BRIEF.md), including Windows-first and every unrun platform/native/audio/CU/security/recovery/performance/accessibility obligation. **Stop before RC testing.**

Preparation ran no formal certifier, full packaged campaign, native/audio/device/CU acceptance or Windows tests. Local ad-hoc signing/package inspection is distinct from public signing submission and distribution. No push/merge/tag/release, consumer promotion or paid/provider use follows.

## Remaining RC acceptance — pending formal prerequisites

- [ ] The developing agent runs the formal levels, with no subagents and no duplicate runs, and the user signs off. Bind the exact corrected source and fixed internal RC-A–F matrix. Preserve blocked preflight, original app and game evidence.
- [ ] Follow TESTING/RELEASE_GATES declaration, owner-private formal root, disjoint Playwright output, manifest-only source/dependency/tool inventories, execution witness and exact-subject verifier/certifier contracts when those levels are invoked. Preparation did not run them; use [the runnable schema3 internal protocol](testing/INTERNAL_RC_FORMAL.md), exact platform/cases, package-once full-content freeze and separately checksummed artifacts. Level2 alone does not establish internal RC acceptance.
- [ ] Bind fresh source/automated/MCP/native UI bidirectional results, actual installed clients, authority/restart/cancellation, persistence/recovery, supported outputs and every selected security/performance/accessibility/platform obligation to the same immutable candidate.
- [ ] Keep unsupported processing and removed provider/credential/product surfaces negative; preserve original/legacy data. Unexplained failures/skips in shipped supported behavior cannot become exclusions.
- [ ] Require independently derived INTERNAL_RC_PLATFORM_PASS separately for darwin-arm64 and win32-x64 at the same corrected source, with no Blocker/P0/P1, missing case or mandatory skip. Prove package/native/ASAR/fuse/full-content/bank/artifact integrity and cleanup after testing. Historical macOS presentation evidence remains historical, not a checked rc.2 result.
- [ ] Complete Windows-first exact-source build/ACL/native/WASAPI/client/installation acceptance. Mac arm64 does not substitute for Windows or another shipping architecture.
- [ ] Complete separately applicable license/SBOM, security/dependency, signing/distribution and production artifact obligations before any authorized publication; macOS Developer ID/Gatekeeper/notarization/stapling remain unearned for this candidate.

## Stable v1 gate

- [ ] Every selected-v1 P0 is Verified and every P1 has met its exit criterion; removed generation/provider/protected-storage rows are not release features and may not be restored as gates or claims.
- [ ] WASAPI/CoreAudio, recording, physical MIDI, PDC/DSP/stretch, and VST3/CLAP synthetic/native gates pass where applicable. The pending AUD-03 candidate receives its own bounded Windows build/review decision.
- [ ] Corrupt-input, codec/interchange, performance, accessibility, persistence/recovery, MCP authority, and complete packaged matrices pass.
- [ ] Level 3 automation + isolated MCP + native Computer Use passes on one immutable checksummed subject whose evidence/log root is disjoint from every Playwright cleanup target.
- [ ] Installer install/uninstall and portable behavior pass on clean target systems.
- [ ] Reproducibility, production and complete build/package advisories, VST3/ASIO decisions, licenses, and SBOM are complete.
- [ ] Repository baseline/owner/remote, CI, signing status, and publication credentials are confirmed.
- [ ] For any macOS release artifact, separately prove CoreAudio endpoint/hot-plug/recording/soak behavior, release entitlements, Developer ID identity, Gatekeeper assessment, notarization, stapling, architecture policy, exact app/archive/update verification, and fresh bidirectional Computer Use. No Keychain/protected-storage matrix is required because the installed app has no persistent secret backend.
- [ ] Replace prerelease metadata with `1.0.0`, finalize the changelog, tag, and publish only after every previous box passes and the user signs off.
