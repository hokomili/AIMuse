# Troubleshooting AIMuse

Start from the current project, source identity and named failure. This guide explains existing recovery and retry choices for source development and the editor. Preserve project data, source bytes and retained evidence while diagnosing a problem. For development commands use [CONTRIBUTING.md](CONTRIBUTING.md); current capabilities and limits are in the [feature tracker](FEATURE_TRACKER.md) and [audio rendering contract](AUDIO_RENDERING.md).

## Node 24 or npm is not found

Check `node --version` and run `node scripts/require-node24.mjs` from the checkout. Activate Node 24.x from `.nvmrc` before running scripts. If the npm wrapper reports that Node 24 or npm-cli.js was not found, set `AIMUSE_NODE24_EXE` and `AIMUSE_NPM_CLI` to the intended existing absolute paths, or activate the matching installation. [The wrapper](../scripts/npm-node24.mjs) propagates those paths to children; it does not install a runtime.

A missing JavaScript dependency may require the authorized locked install through `node scripts/npm-node24.mjs ci`. Preserve `package-lock.json`; changing the lock or an override is a source change with its own review. Native compiler/CMake/platform failures follow [README.md](../README.md) and [MACOS_DEVELOPMENT.md](MACOS_DEVELOPMENT.md). Do not use a package build as a substitute for a source-check diagnosis.

## An edit conflicts or remains pending

A control may retain the clip, device, asset or order observed when interaction began. A peer edit before submission or canonical commit can reject it. Read the current values and failure feedback, then make a fresh explicit attempt. Changing selection or reopening a panel does not authorize rebinding the old draft to new data. An imported cue start preserves its captured end, so choose a cue before that end or deliberately adjust/reset the range first.

Pending command controls exclude repeats until settlement; other projects or independent controls can remain usable. An old reply cannot prove the currently visible project changed. Agents should re-observe the affected revisions and identity before submitting a fresh guarded operation. See [human and agent parity](PARITY_AUDIT.md) and [MCP.md](MCP.md) for the affected operation and busy/conflict contract.

## A project reports an unsupported schema version

A working folder must declare schema 1 in both manifest.json and project.json. Future or malformed versions are refused before legacy defaults or model installation; a future manifest is rejected before parsing the project, and a future project is rejected before reading audit/media. The original bytes are retained. Sequential Open can still admit a later supported project after reporting a refused file.

Preserve the source and use an application version that explicitly supports its schema. Changing only the version number cannot translate unknown future fields. Supported early schema-1 defaults are backfilled in a clone during read, without rewriting the file. Failed unpack may remove only its newly created extraction; the source archive/folder remains. [The refusal corpus](../tests/main/future-schema-refusal.test.ts) covers these source boundaries; it adds no newer schema or migration policy.

## A WAV source no longer matches its asset

Source readers compare the recorded byte length and SHA-256 with the declared file/cache bytes. Growth, truncation, unreadable files or a mismatched hash reject the read; they do not silently rewrite the asset identity. Reimport changed media through controlled import, then deliberately select the intended new asset. Preserve the prior source/cache and project references until their owner chooses what to retain.

Catalogue inspection validates RIFF structure and derives recorded rate/channels/frame count without allocating PCM. This does not prove every format/rate/channel configuration can render or that the PCM is finite. Placement/analysis and rendering apply their own bounded decode contracts. The recorded-size/256 MiB limits for particular readers do not bound all decoded/render memory. [AUDIO_RENDERING.md](AUDIO_RENDERING.md#export-and-failure-behavior) distinguishes these paths and their failure behavior.

## WAV metadata import returns a warning

Valid audio may still import when optional annotations are unsupported or ambiguous. Inspect that file's result instead of treating every warning as complete failure. Supported embedded loop metadata retains exclusive source-frame bounds. Supported cue tables retain original unique IDs and physical frames in file order; default-RIFF labels are retained where representable. Numeric cues remain when only labels must be omitted. Invalid cue tables are omitted with a warning, while original source bytes retain their annotations.

Import does not apply loop/cue metadata automatically. Choose Use embedded loop source or a Source cue and Use cue as start in the Audio editor when that source region is intended. The Sampler's separate embedded-loop range action preserves its own root/reverse/Loop choices. See [imported source cues](AUDIO_RENDERING.md#imported-source-cues), [Sampler regions](AUDIO_RENDERING.md#wav-sampler) and the editor's displayed frame bounds. Other loop forms, encodings and recipient-app acceptance remain separate limits.

## Source and Processed waveforms differ from the mix

Source waveform is an approximate source envelope for the selected bounds/direction, before clip gain, fades, pitch and loop rendering. Processed waveform bins actual clip samples after source bounds, gain, fades, reverse, repitch, resampling, loops and clip mute, before track effects, faders, sends and mixing. It therefore cannot establish a final mixed/master level. Use the existing rendered mix measurement to observe the mix before export normalization; neither result is a live hardware meter.

A current processed read failure exposes Refresh processed waveform. A changed clip/project/source requires a fresh captured observation; refreshing is read-only and does not fix changed external bytes or modify the clip. A full source-read queue asks for retry after current reads finish. Source waveform, quiet-edge proposals and processed waveforms share that bounded queue. Authenticated `media_manage observe-clip` also uses fair admission; re-observe all requested revisions/hash after busy/stale results. See [processed clip waveform](AUDIO_RENDERING.md#processed-clip-waveform) and [MCP.md](MCP.md).

## Render or export reports unsupported processing

Read the named `unsupported-audio-render` entity and next action. Unsupported contributing processing fails rather than being silently omitted from a completed master. Bypass/remove the named processing deliberately or render it elsewhere and import a supported WAV. Muted/noncontributing descriptors follow the documented render contract; preserved editable data alone does not prove it is audible.

FLAC/MP3 export and other unsupported stored choices do not become WAV automatically. Deliberately choose WAV when it is suitable. Review SFX manifest/job warnings for omitted cues, label encoding, loudness constraints and loop verification. [AUDIO_RENDERING.md](AUDIO_RENDERING.md) describes the supported synth/effects, source bounds, normalization and known audible limits.

## A cancelled or failed job has partial results

Inspect the same owner job and its result/partial fields, then re-observe the project and the declared destination before another non-idempotent request. Waiting cancellation can have zero effects; admitted work may already have written output, promoted cache, saved a project or committed an asset. Cancellation is terminal but cooperative and does not promise rollback or interruption of every in-flight call. Late retained effects can still appear in the cancelled job.

Do not assume cancellation rolls back retained artifacts or project edits, and do not retry the request automatically. Cleanup follows the producer-specific report; for example, failed unpack may remove its newly created destination while preserving the source archive. Job visibility and decisions remain owner/human scoped. Consult [MCP.md](MCP.md) for the producer-specific save/import/render/export contracts; a partial-result warning is not permission to scan or clean output roots.

## The editor shows its recovery screen

Retry editor remounts the editor against current engine state. Reload editor explicitly reloads its current page; use it when Retry keeps returning to the same startup problem. Neither action restarts the engine, discards a project or replays the failed edit. Playback and agent work may still run while the editor is unavailable; inspect their current state before repeating an action. Retry, Copy diagnostics and Reload remain in that Tab order.

Copy diagnostics is explicit and bounded to app version/platform/architecture, an error category and affected views. It excludes project content, paths, error messages and stack text. A copy failure offers an explicit retry. This recovery screen also covers App module fetch/parse/evaluation failures, plus React render/lifecycle failures and uncaught JavaScript errors/unhandled promise rejections in the mounted editor window. Loading editor appears while the current App module is pending; no workspace request begins before it loads. Diagnostics may add the fixed window-error or unhandled-rejection category; they still exclude raw event/rejection text. The first failure remains until explicit Retry, and a late copy cannot change a replacement recovery screen. Already-sent engine/agent work may settle independently. Handled failures/resource events do not trigger this screen; failures before the small entry/boundary/React runtime mounts, preload failures, other realms and native renderer-process acceptance remain separate gaps. [Global-error evidence](../test-results/development-autonomous-20260930/renderer-unhandled-recovery/report.md) and [App module recovery evidence](../test-results/development-autonomous-20260930/editor-bootstrap-recovery/report.md) cover the recovery actions. See [the recovery boundary](../src/renderer/EditorErrorBoundary.tsx) and [ARCHITECTURE.md](ARCHITECTURE.md).

When the editor process stops or its main page fails to load, the main process offers Reload editor or Later. Later is the default and Escape choice; Reload reconnects to current project state while engine/agent work can continue. Local unsent drafts may be lost, and already-sent work can settle independently. An initial page-load failure retains its recovery window. You can retry after Later through View → Reload or Cmd/Ctrl+R; failed pages retry AIMuse’s own entry, while an ordinary process reload keeps the current page. Child-frame failures and cancelled navigation do not open this prompt. Loading/failed editor status stays unavailable until a successful page load; an error document does not count. A manual reload, window close or new current window retires an old recovery choice. Main contains unavailable-frame notification errors so they cannot change a durable edit result or block other observers. Reload observes current state rather than replaying missed notifications. [Delivery-failure evidence](../test-results/development-autonomous-20260930/editor-event-forwarding/report.md), [process-recovery evidence](../test-results/development-autonomous-20260930/editor-process-recovery/report.md) and [page-load/menu evidence](../test-results/development-autonomous-20260930/editor-load-recovery/report.md) use injected frames/lifecycle events. Actual native startup/crash/dialog/reload acceptance remains pending.

## An external agent cannot connect

Use Agents → Connect an external agent to prepare the selected client's static stdio launcher settings. Configure that client under its own scope; AIMuse copies settings and does not edit another application's configuration. The launcher carries the intended engine profile and no bearer or per-launch secret. Do not repair connection failures by opening protected incident artifacts, adding provider credentials or weakening private profile/path checks.

Confirm that the intended engine/profile is available and use the documented MCP setup/lifecycle guidance. A rejected unsafe alias/profile is a boundary failure to diagnose, not a reason to disable validation. Preserve the named failure and exact source/package identity in your report. [README.md](../README.md#lifecycle) and [MCP.md](MCP.md) describe current setup and reconnection; native named-client/platform acceptance remains separate from injected source tests.
