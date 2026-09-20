---
name: bcv-plugin-terminal
description: Explains the Terminal of B-Roll Canvas — the always-on log service (log, term, levels, details, topics, the error-preserving ring, Copy for AI), the log bridge that narrates every command / event / run / plugin / setting / window error into it, and the plugin that contributes the bottom drawer on every tab with level / topic / channel / search filters as commands plus terminal.read for agents; use when debugging, narrating work, reading errors by plugin or topic, or adding a panel contribution.
---
<!-- AUTO-SYNCED from src/plugins/terminal/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Terminal

**In one sentence:** everything the app does lands in one log; the *service* (`store.ts`) is always on, the *log bridge* (`src/state/logBridge.ts`) feeds it every command, event, run, plugin, setting and window error, and the *drawer* that shows it is a plugin contribution in the `shell-bottom` slot — a bottom drawer on every tab, opened from the shell bar.

## Words first
- **Line** — one entry: a time, a **level** (debug / info / warn / error), a **tag** (who wrote it: `flow`, `gen`, `cmd`, `run`, `library`, …), a **topic** (which part of the app, derived from the tag — see below), the text, an optional long **detail** (a stack, a payload) behind an expander, and the **correlation ids** (`pluginId`, `runId`, `nodeId`, `commandId`, `canvasId`).
- **Topic** — `api` (the provider service and the agent gateway), `generation`, `commands`, `runs`, `canvas`, `library`, `documents`, `studio`, `media`, `storage`, `plugins`, `workers`, `settings`, `app` (everything else). "API problems" = topic **api** + level **warn** (or error).
- **Channel** — the plugin that wrote the line (the SDK stamps `pluginId`), or `core`.
- **The shell bar** — the strip at the very bottom of the window: the Terminal toggle with the unseen-error badge, the live error / warning counts (click = open on that level), the last line, pending work, the engine chip, the version.

## The service (always on)
- `log(tag, text)` / `term.debug|info|warn|error(tag, text, detail?, ctx?)` / `term.withCtx(ctx)`; every line gets its topic from `topicOf(tag)` at push.
- The ring holds **2500** lines; when full the **oldest non-error** line goes first (C17: chatter never pushes a real error out).
- Subscribes to `command.failed` itself (soft codes warn, the rest error). Announces `terminal.entry` with ids only — never the text.

## The log bridge (FP3-2)
Installed once by the app shell. It narrates, at **debug** unless something went wrong:
- every **successful command** from the kernel action log (name · source · plugin · duration · snapshot · undo; the bounded params as the detail) — failures are the service's, never twice;
- every **hub event** except the chatter (`terminal.entry`, `command.*`, `run.progress`, `canvas.changed`, `media.urlMinted`, `work.pendingChanged`, `worker.statusChanged`): runs created / moved / finished, canvas opened / saved / edges, node statuses, ingest drops and probes, media probe hits and URL swaps, plugin activation / failure / disable / install, settings changes (**the key only, never a value**), theme, engine mode, the docs hub, the Studio pool, and a plugin's own events (namespace = tag, payload = detail, bounded to 2 KB);
- **window errors and unhandled promise rejections**, with their stacks; a **React error boundary** around the canvas and the tabs writes render crashes here and offers "Reload this surface".

## What the plugin contributes
- Panel `terminal` in slot `shell-bottom` (a resizable bottom drawer, on every tab and on the project gate; the shell bar toggles it).
- Commands `terminal.toggle { open? }`, `terminal.clear`, and the filters — `terminal.setLevel { level }`, `terminal.setTopic { topic }`, `terminal.setChannel { channel }`, `terminal.setQuery { query }` (a case-insensitive substring over the text, the tag, the topic and the ids), `terminal.resetFilters` — plus **`terminal.read { limit, level?, topic?, query? }`**: the newest matching lines for an agent, exactly what a person sees.
- Per line: copy (message + detail), **Copy for AI** on warnings and errors (entry + last 5 actions + engine + version as JSON), the crosshair that shows the card on the canvas — the buttons sit at the row's right edge on hover. **Copy visible** copies the filtered lines. "Doc JSON" dispatches `docs.printJson`. The **Actions** chip swaps the body for the kernel action log.
- **The text (2026-09-20)**: the body reads like a terminal — black, monospace, larger type — one line per entry, `HH:MM:SS.mmm │ LEVEL │ tag │ text`, and the detail (a stack, a payload) printed right under it, indented under the same bar: nothing to click open. Levels colour the text (debug grey, info white, warn amber, error red). Too small on a 4K screen? Settings → Interface → Interface scale draws the whole app larger.

## Debugging recipes
- *A generation failed*: level **error** (or the shell bar's error chip), then the run id in the search box shows every line of that job — submit, polls, Google's reason.
- *"Is the API up?"*: topic **api** — the provider's requests, the agent gateway's calls.
- *What just happened on the Studio tab*: topic **studio**; on the Documents tab: **documents**.
- *What did the agent do*: channel **core** + search `agent`, or the Actions chip (source `agent`).

## How to extend it
- A new panel elsewhere: `ctx.panels.add({ id, slot: "canvas-right" | "shell-bottom", component })`; new slots are a kernel change (`PanelSlot`).
- A new topic: add the tag → topic row in `TOPIC_OF_TAG` (`store.ts`) and the value to `TermTopic` / `TOPICS`.
- A new narrated event: a case in `narrateEvent` (`src/state/logBridge.ts`) — unknown events already land as debug lines with their payload.
