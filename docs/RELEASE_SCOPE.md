# Internal project-agent release candidate scope

Updated: 2026-12-09. Candidate target: **`0.1.0-rc.2`**.

On 2026-10-25 the user froze this candidate around internal project-agent music and SFX work: authenticated local authoring, guarded edits and inspection, persistence/recovery, and useful game-audio outputs. This document defines that finite scope. The October25 preparation stopped before testing. Remaining RC acceptance uses the [schema3 internal protocol](testing/INTERNAL_RC_FORMAL.md); the developing agent runs it, and the user signs off.

This supersedes broad roadmap continuation and the September9 RC1 scope. Existing RC1 consumers remain on their immutable package. It does not change historical certificates, mark roadmap rows Verified, or claim RC acceptance/publication.

## Frozen must-haves

| ID | Required internal workflow | Preparation boundary |
| --- | --- | --- |
| RC-A | Reliable authenticated local tool entry and capability discovery | Static no-secret stdio setup, target-profile/instance ownership, restart/reconnect and truthful prerequisite/connection errors; preserve installed-client compatibility and no automatic replay. |
| RC-B | Agent composition and guarded editing | Supported MIDI/timing/arrangement/mixer/automation, built-in and SoundFont instruments and verified WAV assets; preserve exact musical data, revisions, human protections, actors, history and existing supported checkpoint/variant operations. |
| RC-C | Inspection and truthful completion | Canonical state, capabilities, relevant media, jobs, warnings, actual output and registration; pending/cancelled/failed/uncertain outcomes never imply success or retry. Human UI changes address safe correction/handoff or a concrete in-scope regression. |
| RC-D | Save, reopen and recovery | Existing project/asset/checkpoint/journal/history paths preserve authored data and ownership; missing/corrupt/unsupported inputs fail closed with useful diagnostics and original bytes retained. No new general recovery/retention design. |
| RC-E | Supported game-audio output | Existing offline PCM WAV master/stem/SFX output with explicit range/tail/loop/cue/loudness options and identified built-in/SoundFont/WAV dependencies. Unsupported processing or formats remain explicit errors. Measurements retain their stated estimation limits. |
| RC-F | One local candidate and prepared handoff | Exact source/version/branch, package/hash/architecture/dependencies/native helpers, security/license observations, focused evidence, limitations and an RC test brief. Stop before its execution. |

A preparation blocker is a reproducible failure or demonstrated missing behavior needed by RC-A–F. The [compact coverage/blocker matrix](RC2_PREPARATION_MATRIX.md) separates defects, preparation work, unrun acceptance and deferral. Missing old evidence alone is not a product defect. Current source inspection and earlier focused evidence do not certify a new package.

## Deferred for RC2

- Pitch-preserving stretch/warp and new stretch dependencies. Use supported authored timing and repitch/resampling; unsupported processing refuses honestly.
- Production compressed PCM decode/encode and new codec integration. Supported production inputs are existing MIDI, verified WAV and supported SoundFont paths; output is PCM WAV. Preserve truthful existing metadata/catalog/limited import behavior. No sibling ffmpeg dependency or new provider.
- Full live/offline graph/PDC parity, new endpoints/count-in and broad DAW expansion. Keep supported managed preview/live behavior and its limits; fix only an observed frozen-workflow failure.
- Broader interchange/transfer, including multi-track cross-project mapping, new device/Bezier/ranged-marker/sidechain translation and receiver equivalence. Preserve existing lossless MIDI/DAWproject behavior, original retention and omission reports. Inspection-only704 did not assign a feature.
- Recording, physical MIDI, SDK-backed third-party hosting, live Write/Touch/Latch, full freeze/unfreeze and further comp semantics. Descriptors/metadata do not establish runtime support.
- General feature parity/polish, new persistence stores/lifecycles, broad benchmarks and public distribution expansion. Providers/generation adapters/credential backends remain outside the product.

Exclusion never permits removal or silent regression of implemented supported behavior. Stored unsupported data stays readable according to existing compatibility contracts; a render must not silently omit unsupported processing. Existing mixed SFX batches may retain supported files and explicit per-deliverable omission warnings; callers must inspect both job and manifest warnings. A top-level non-WAV audio export request fails rather than selecting WAV.

## Preparation, acceptance and publication

Preparation covers proportionate focused non-CU maintainer checks, necessary build/dependency/native compilation, read-only package checks and the single normal Mac development slot in [DEVELOPMENT.md](DEVELOPMENT.md). It does not include full packaged acceptance, native/audio/device/CU acceptance, Windows testing or formal certifiers. The [RC2 test brief](testing/INTERNAL_AGENT_RC2_BRIEF.md) preserves the original prepared subject and points to the remaining-test protocol; no harness check supplies an acceptance verdict.

Windows is the primary platform. A host arm64 package is only a local test candidate; Windows runtime, ACL/installed-client/native/audio behavior remains unrun. The RC test must bind the corrected committed source, a fresh formal immutable package and its complete content/separate release artifacts, apply RC-A–F plus negative tests for excluded operations, and retain the mechanical evidence/ownership protections in [TESTING.md](TESTING.md). Existing Level1–3 machinery yields no result until a run completes; a lower level or maintainer pass cannot stand in for RC acceptance. Full-DAW/stable-v1 and public-distribution requirements remain in [RELEASE_GATES.md](RELEASE_GATES.md) and [the checklist](RELEASE_CHECKLIST.md).

No push, merge, tag, release, public signing/notarization submission, consumer promotion, paid/provider use or destructive cleanup follows from preparation or harness correction; each needs the user's go-ahead. Formal runs never go through a subagent. Version metadata means preparation target, not release verdict. Exact candidate completion is recorded outside the replaceable app in the preparation receipt, not inferred from this document or historical checkboxes.
