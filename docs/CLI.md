# AIMuse from the terminal

**Agents use the CLI by default.** Use MCP when requested or needed for compatibility. Existing production projects pinned to RC1 keep their locked app and workflow until an authorized upgrade. RC1 predates this interface.

## Choose the workspace

Use the same selector for discovery and work. `aimuse --where` reports the executable, version, build, scope, profile, workspace, output folder and mode without starting a studio or opening a project.

| Intent | Check | Work |
| --- | --- | --- |
| A project | `aimuse --project "/path/to/project" --where` | `aimuse --project "/path/to/project" stream` |
| Personal work | `aimuse --personal --where` | `aimuse --personal stream` |
| The user's open tab | `aimuse --personal --live status` | `aimuse --personal --live stream` |
| A specific engine | `aimuse --profile DIR --where` | `aimuse --profile DIR --live stream` |

Replace `stream` with `tools` for discovery. Use `schema apply` for a complete input contract. Start a stream with `{"command":"status"}`. Confirm the intended project before editing. Keep that stream for edits, undo and jobs. After an uncertain write, inspect the project and trace before deciding what to do. The original `session` and `commands` names still work.

- Without a selector, the CLI chooses the nearest ancestor with a Git or AGENTS.md marker, otherwise the current directory. Starting in your home directory selects personal work. Specify the root explicitly when a project spans repositories.
- Each canonical project root maps to a separate profile under `~/.aimuse/project-profiles/`. Selecting a project grants export access only in its [output folder](#project-exports). `--profile DIR` selects an existing or new custom profile. `--user-data-dir=ABSOLUTE_PATH` is also accepted.
- A profile with a live discovery record selects the running engine. A missing record selects the standalone journal. The two stores are separate. Explicit `--live` requires the running app and fails if unavailable. Used alone it targets the personal app. Use `--standalone` for offline work even if the app is open. An invalid live record or lost connection never triggers a fallback or a retry.
- The desktop executable takes `--cli` first, for example `AIMuse --cli --personal tools`. With Node 24 and development dependencies, replace `aimuse` with `node scripts/aimuse.mjs` or `npm run -s cli --` from the checkout. The package declares an `aimuse` executable for linked checkouts. `development-source` in `--where` identifies a source launcher.
- To share a background engine, start the desktop executable with `--headless --user-data-dir=DIR`, using the absolute profile from `--where`. This starts the private CLI connection. Add `--with-mcp` only for [MCP compatibility](MCP.md). A normal graphical launch supports both transports. Use `--no-mcp` to disable the listener.

## Project exports

**Available since RC4.** Check `aimuse --project DIR --where` for `outputFolder`. Both new and existing project profiles default to `<project>/output/aimuse`. The first export creates missing subdirectories. Personal and custom profiles have no default export grant. An explicit authority policy turns off the automatic grant. Pair `--authority-policy FILE` with `--trust-output-folder DIR` to permit repeated exports only within a policy write root. Policy expiry and runtime limits still apply. The frozen RC3 and locked RC1 applications do not include this feature.

On Windows with Node 24, use `scripts\aimuse.cmd` from the source checkout. If another Node version is on PATH, set `AIMUSE_NODE` to the full Node 24 executable path. On Mac use the development `aimuse` command. Both use the same project selector.

With the project root as the shell's working directory, use the default path as follows. From any other directory, pass the absolute path shown by `--where`.

```sh
aimuse --project . --where
aimuse --project . export master output/aimuse/music/theme.wav
aimuse --project . export master output/aimuse/music/theme.wav --overwrite
```

To designate an existing project subfolder once, put `output-folder.json` in the private **profile** printed by `--where`, outside the checkout. For example, use `{"projectRoot":"/absolute/path/to/game","outputFolder":"assets/music"}`. Use the actual canonical root and a child folder. Restart the owning engine after changing this preference.

For a one-launch override, use `aimuse --project . --standalone --trust-output-folder ./generated-assets stream` or start the desktop executable with `--project DIR --trust-output-folder DIR`. A live client may repeat the owner's folder as a check. It cannot change the grant. The original desktop `--user-data-dir` route also recognizes the project's private profile. An older engine cannot acquire this feature from a new client.

WAV masters, stems, SFX batches and manifests, MIDI and DAWproject exports share this permission. In a stream send `"overwrite":true` to replace existing output. The grant does not cover reading, deleting, native project saves, portable project packs, or other destinations. Links, junctions, traversal and native project directories are refused. If an export fails, check the job and any partial outputs before trying again.

## Edit the running app

Use `--live` to join the app's current workspace, including unsaved changes. You can leave MCP disabled. The **Agents** panel shows **Live CLI · Ready** when the app is accepting terminal clients. With the updated app running, try these commands from the checkout.

```sh
npm run -s cli -- --live status
npm run -s cli -- --live inspect clips
npm run -s cli -- --live stream
```

In that session, send the following JSON lines one at a time. The first line reads the current tab. The second inserts an editable drum part into the song. The third inspects it and the last undoes that agent's edit.

```jsonl
{"command":"status"}
{"command":"starter","args":{"kind":"drums","at":0}}
{"command":"inspect clips"}
{"command":"undo"}
```

- Most commands default to the active tab at the time of the request. To stay on one project while a person changes tabs, read `activeProjectId` from `status` and pass it as `args.projectId` on each project command or as `--project-id ID` from the shell. Transport follows the active project. Creating a project while the editor is attached leaves the person's tab active. Use the returned `createdProjectId` to work in the background.
- For a custom app profile use `aimuse --live --profile DIR status`, with the same user data directory passed to the desktop as `--user-data-dir=DIR`. For the desktop executable use `AIMuse --cli --live status`. For a graphical launch, use `--no-mcp` if you want the MCP listener off. The CLI uses the same local connection in either case.
- Live mode shares the running engine's locks, revisions, audio, jobs and approval policy. Use one session for actor-specific history and job IDs. The app shows this actor in **Agents**. Closing the session disconnects the actor and leaves the editor and its work open. A new connection gets a new actor.
- Live commands cannot install file grants, change the native audio configuration, force-close a dirty project or restore the whole project over unsaved work. If a job needs approval, `approval_required` means it remains pending for a person in AIMuse. Inspect that job in the same session. Do not submit it again.
- No running app, wrong profile or failed authentication returns an error. Live mode never falls back to an independent project. After a lost response, inspect the project before deciding whether to issue another edit.

## Make a track in a standalone workspace

Use a new project name. The working directory in these examples is a directory you have permission to use.

```sh
aimuse --project . --standalone new "Glass Tide" --bpm 120
aimuse --project . --standalone starter chords --at 0
aimuse --project . --standalone starter drums --at 0
aimuse --project . --standalone inspect clips
aimuse --project . --standalone save ./Glass-Tide.aimuse --trust-folder .
aimuse --project . --standalone export master output/aimuse/mix.wav
aimuse --project . --standalone export midi output/aimuse/parts.mid
```

To design a cue, run `aimuse --project . --standalone new Chime --kind sfx`, then `aimuse --project . --standalone starter pickup --variants 3`, `aimuse --project . --standalone inspect sfx` and `aimuse --project . --standalone export sfx-batch output/aimuse/cues`. WAV is the supported audio output format.

## Keep an agent session open

Start `aimuse --project . --standalone stream`. Send one JSON object per line. Read each response before deciding on the next edit. Here is a complete input stream you can also pipe from a file.

```jsonl
{"id":1,"command":"new","args":{"name":"Pulse","bpm":120}}
{"id":2,"command":"score","args":{"clientOperationId":"pulse-1","score":[{"name":"Keys","beats":2,"notes":[[0,60,1,80],[1,67,1,90]]}]}}
{"id":3,"command":"inspect clips"}
{"id":4,"command":"undo"}
{"id":5,"command":"redo"}
{"id":6,"command":"export master","args":{"destination":"output/aimuse/pulse.wav","endTick":1920}}
```

Notes use start beat, MIDI pitch, duration in beats and velocity. A quarter note is 960 ticks. Use `preview: "after"` or `"compare"` on an edit for short base64 WAV blocks in `audio`. Always check the commit status independently of preview availability.

- A request has a `command`, optional `args`, optional string or numeric `id` and optional `wait`. A reply has `ok`, the request ID when supplied, and any `data`, `next`, `audio`, `error` or `message`. A suggested `next.command` can use the long command name.
- By default the CLI waits for job completion. Send `"wait":false` for a background job and use its `data.id` with `job inspect`, `job wait` or `job cancel` in the same session. Finish input to exit. Standalone sessions drain outstanding work. Live jobs belong to the app. Failed commands return a nonzero exit code. A session continues after a command error and exits nonzero if any request failed. If the reader closes standard output early, the CLI stops: it runs no later request, writes one line to stderr and exits with code 141. The last request may have run, so inspect the project before repeating it.
- Keep one session for actor-specific undo, redo, live transport and jobs. In standalone mode, run `aimuse --standalone --audio stream` to request native playback with an available audio helper. Check `status` for the effective driver. The default offline engine renders without playing audio through a device.
- Standalone journals persist in the workspace shown by `--where`. The personal standalone journal remains at `~/.aimuse/aimuse-cli`. One process owns each profile. If interrupted, verify the PID in `session.lock` has exited before removing a stale lock. A new process gets a new actor. Use `--live` for the desktop workspace.

## Find and use any agent command

`tools` lists the 12 shared command families and local helpers. `schema apply`, `schema export` and `schema session` show exact JSON inputs. Use `help tasks --query drums`, `help presets --query piano`, `help score` or `help operation-schemas --operation-kind track.add` to discover examples. Long names use the same JSON fields as the [shared agent reference](MCP.md).

| Command | Long name | Useful starting points |
| --- | --- | --- |
| `help` | `aimuse_help` | Tasks, presets, examples and operation schemas |
| `project` | `project_manage` | new, list, activate, open, save, close, pack, unpack, checkpoint, branch, compare, merge, discard-branch |
| `inspect` | `project_observe` | tracks, clips, notes, events, devices, assets, mix, routing, automation, takes, structure, sfx, versions |
| `apply` | `project_apply` | score, starter, transform or an operations array |
| `history` | `history_manage` | undo and redo |
| `transport` | `transport_manage` | status, play, pause, stop, seek and loop |
| `media` | `media_manage` | list, import, analyze, observe-clip, measure-mix, audition and consolidate |
| `plugin` | `plugin_manage` | catalog, scan, instantiate, set-parameter, set-preset, bypass and remove |
| `export` | `export_manage` | master, stems, sfx-batch, midi, dawproject and pack |
| `job` | `job_manage` | list, inspect, wait, cancel and approval-dependency |
| `presence` | `session_manage` | inspect, update, leave and join |
| `replay` | `trace_replay` | Inspect a transaction by ID without applying it again |

Local commands include `status`, `trace`, `restore CHECKPOINT_ID`, `retained VARIANT_ID`, `asset ASSET_ID` for analysis or audition bytes, `waveform ASSET_ID`, `trim`, `groove read` and `report read`. Read the library capture before changing it. Keep a report in the same session as its export.

Supply fields as flags such as `--clip-id` or use one of `--json`, `--file` and `--stdin` for a JSON object. `score` also accepts an array of parts and `apply` accepts an array of operations. Use camelCase in JSON, with at most 4 MiB per request. For example, pipe `{"paths":["take.mid"]}` into `aimuse media import --stdin --trust-folder .`. Project commands also work as standalone verbs. Use `inspect` without a view for the full document, or page through a view with `--limit` and `--offset`.

## Preserve work and authority

- Use `list`, `--project-id` and `inspect` to confirm the target. Supply a fresh `clientOperationId` per edit intent. The CLI supplies an ID and label if omitted. Respect revision guards and locks. Check the trace and project after an uncertain result. Never assume a failed operation rolled back partial writes.
- Closing a standalone CLI does not save over a working folder. Use `save PATH` explicitly. Grant only approved paths via repeatable `--trust-folder DIR` for reads and new writes. For ordinary writes outside the export grant, existing destinations also require `--overwrite-path PATH`. Exports additionally require `--overwrite`. A policy file replaces general trust and exact-path flags. It can narrow an explicit export grant.
- Grants belong to the launching process. A session request cannot grant authority or approve its own job. Standalone mode cancels any request needing human review. Live mode leaves it pending in the app. See [authority](AUTHORITY.md). Human-only editor actions and unsupported device features remain unavailable to an agent.
