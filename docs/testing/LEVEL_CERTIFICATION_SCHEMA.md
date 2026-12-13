# Release level certification schemas

`scripts/release-level-certifier.mjs` accepts schema version 2 for Levels1/2 and the explicitly scoped schema version 3 described below for internal Level3. The following base table describes Levels1/2. The agent running the level must exclusively create the certification JSON below the protected formal run root after cleanup. Extra, missing, or renamed fields are rejected. The field lists match `schemaFields` in `scripts/formal-release-contract.json`. The `independent` in the kind names is historical; there is no separate tester.

The top-level object contains exactly:

| Field | Required value |
| --- | --- |
| `schemaVersion` | `2` |
| `kind` | `"aimuse-independent-level-certification"` |
| `level` | `1` or `2`, matching declared inputs |
| `overall` | `"PASS"` |
| `startedAt`, `finishedAt` | UTC ISO timestamps; finish must not precede start |
| `interfaces` | Exact interface object described below |
| `subject` | Exact caller-held digest object described below |
| `report` | Owner-private report binding |
| `cases` | Every contract case, in exact contract order |
| `findings` | Exact severity object |
| `coverageExceptions` | Empty array |
| `cleanup` | Exact all-true cleanup object |

There is no `tester` field. Since 2026-12-09 neither the certification nor the declared inputs carry tester, task, model or effort attribution; declared inputs no longer have `implementationTaskId` or `expectedIndependentTester`. Historical GPT-6 Sol/Luna/Astra declarations and certificates keep their original attribution and originally pinned verifier controls, validated against their original source. Do not rewrite them.

`interfaces` contains exactly:

```json
{
  "sourceInspection": "manifest-authorized-only",
  "computerUse": "native-computer-use",
  "mcp": "isolated-qa-mcp",
  "playwrightSubstitute": false
}
```

`subject` contains exactly `declaredInputsSha256`, `automationObservationsSha256`, `automatedVerificationSha256`, `packageManifestSha256`, `subjectIdentitySha256`, `executableSha256`, and `applicationAsarSha256`. Copy none of these from prose or a prior run; bind the exact caller-held files and the current independently derived automated-verification object.

`report` contains exactly `path`, `bytes`, and `sha256`. `path` is relative to the formal run root. The report and every case artifact must be a real owner-private file below that unchanged root.

`cases` has one object for every ID in `formal-release-contract.json` at `certification.<level>.requiredCaseIds`, in that exact order. Each case contains exactly `id`, `outcome`, and `evidence`; `outcome` is `"PASS"`, and `evidence` is a nonempty array of objects containing exactly `path`, `bytes`, and `sha256`. At least one binding per case must have a path and content digest used by no other case, and that artifact must contain the case-specific observations needed for independent review. A shared artifact may support multiple cases only as additional evidence; one generic file cannot satisfy the case set.

`findings` contains exactly the array fields `BLOCKER`, `P0`, `P1`, `P2`, and `P3`. A Level 1 pass requires empty `BLOCKER` and `P0` arrays. A Level 2 pass requires empty `BLOCKER`, `P0`, and `P1` arrays, matching the severity policy in `TESTING.md` and the exact `disallowedFindingSeverities` contract. `coverageExceptions` must be empty; a missing mandatory observation is `BLOCKED`, not a certifiable pass.

`cleanup` contains exactly these keys, all `true`:

```json
{
  "credentialsRedacted": true,
  "engineStopped": true,
  "noRunOwnedProcessSurvived": true,
  "packageReverifiedAfterStop": true,
  "formalRootIdentityStable": true
}
```

The certification's `overall: "PASS"` is a disposition, not the release result. Pin the verifier, witness, and final-certifier bytes separately. Only the exclusively published `independently-derived-full-level-verification` output may make the final Level 1/2 `PASS` claim. That final verification contains exactly `schemaVersion`, `reportKind`, `verdict`, `level`, `certifierSha256`, `source`, `package`, `evidence`, and `limitations`; it has no `tester` field.

## Scoped internal RC schema3

Use [INTERNAL_RC_FORMAL.md](INTERNAL_RC_FORMAL.md) for commands, prerequisites and case meanings. Keep the same exact top-level fields as the base table, with `schemaVersion: 3`, `kind: "aimuse-independent-internal-rc-platform-certification"`, `level: 3` and `overall: "INTERNAL_RC_PLATFORM_PASS"`. Generic PASS, a schema2 certificate, an extra acceptance field or an unrestricted scope is rejected.

Interface/report/findings/cleanup shapes remain exact, and there is no `tester` field. The predeclared `scopeSelection` has no tester task ID. Blocker/P0/P1 arrays and coverageExceptions must be empty; every cleanup value must be true.

The subject has all seven base digests plus exactly:

| Additional subject field | Exact binding |
| --- | --- |
| `scopeSelectionSha256` | SHA-256 of stable recursively key-sorted JSON for the complete predeclared selection (`selectionDigest` in release-scope.mjs) |
| `platformKey` | Selected `darwin-arm64` or `win32-x64` |
| `packageContentManifestSha256` | Independently verified `packageContent.reference.sha256` |
| `packageContentEntriesSha256` | Independently reproduced `packageContent.entriesSha256` |
| `releaseArtifactsManifestSha256` | Independently verified `releaseArtifacts.reference.sha256` |

`cases` must exactly follow `declaredInputs.scopeSelection.requiredCaseIds`: the fixed twenty base cases from `contract.certification["3"].requiredCaseIds`, followed by RC-F-03 only on Windows. Each needs outcome PASS and case-exclusive review evidence covering all required observations. Mandatory failures/skips, missing/reordered/extra cases and recycled evidence cannot pass. The fixed cases, platforms, kinds and exclusions are reproduced by the verifier rather than trusted as caller-selected omissions.

After cleanup the certifier freshly derives automated verification and reproduces full package content, source-pinned bank and all release artifacts. Its schema3 result is `independently-derived-internal-rc-platform-verification` with `verdict: "INTERNAL_RC_PLATFORM_PASS"`: the base final-verification fields plus scopeSelection/releaseArtifacts/packageContent, with no `tester` field. It is a result only for the observed platform. It confers no other platform, unrestricted Level3, stable-v1, signing or public-distribution claim.
