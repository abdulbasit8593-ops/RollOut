---
name: bcv-plugin-terminal
description: Explains the Terminal of B-Roll Canvas — the always-on log service (log, term, levels, details, topics, the error-preserving ring, Copy for AI), the log bridge that narrates every command / event / run / plugin / setting / window error into it, and the plugin that contributes the bottom drawer on every tab with level / topic / channel / search filters as commands plus terminal.read for agents; use when debugging, narrating work, reading errors by plugin or topic, or adding a panel contribution.
---
<!-- AUTO-SYNCED from src/plugins/terminal/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Terminal

## Purpose

The Terminal is the app's debugging surface: everything the app does lands in one log, and the drawer at the bottom of the window shows it with filters. A person reads it to see why a generation failed; an agent reads the same lines through `terminal.read` to diagnose the app without a human at the keyboard.

We want three things. The log must be complete without anyone remembering to log: every command, every event, every run transition, every plugin activation, every settings change and every window error is narrated by ONE bridge, not by sixty call sites. A real error must never be pushed out by chatter, and the log must never carry a secret. And the drawer must be reachable from every tab, yet remain a plugin: switch it off and the log service keeps narrating — only the drawer goes.

We achieve this with a *service* (`store.ts`: `log`, `term`; the lines live in `termLog` in `log.ts`, a ring of 2500 lines with O(1) counters, always on because it is module-evaluated), the *log bridge* (`src/state/logBridge.ts`, installed once by the app shell, subscribed to the action log, the event hub's `*` and the window), *topics* derived from each line's tag, and the plugin, which contributes the drawer as a `shell-bottom` panel plus eight `terminal.*` commands — the filters and the read.

**In one sentence:** everything the app does lands in one log; the *service* (`store.ts`) is always on, the *log bridge* (`src/state/logBridge.ts`) feeds it every command, event, run, plugin, setting and window error, and the *drawer* that shows it is a plugin contribution in the `shell-bottom` slot — a bottom drawer on every tab, opened from the shell bar.

## Words first

- **Line** — one entry: a time with milliseconds, a **level** (debug / info / warn / error), a **tag** (who wrote it: `flow`, `gen`, `cmd`, `run`, `library`, …), a **topic** (which part of the app, derived from the tag — see below), the text, an optional long **detail** (a stack, a payload) printed under the line, and the **correlation ids** (`pluginId`, `runId`, `nodeId`, `commandId`, `canvasId`).
- **Topic** — `api` (the provider service and the agent gateway), `generation`, `commands`, `runs`, `canvas`, `library`, `documents`, `studio`, `media`, `storage`, `plugins`, `workers`, `settings`, `app` (everything else). "API problems" = topic **api** + level **warn** (or error).
- **Channel** — the plugin that wrote the line (the SDK stamps `pluginId`), or `core`.
- **The shell bar** — the strip at the very bottom of the window: the Terminal toggle with the unseen-error badge, the live error / warning counts (click = open on that level), the last line, pending work, the engine chip, the version.

## The service (always on)

- `log(tag, text)` / `term.debug|info|warn|error(tag, text, detail?, ctx?)` / `term.withCtx(ctx)`; every line gets its topic from `topicOf(tag)` at push (a tag without a row is `app`).
- The ring holds **2500** lines (`MAX`) in two lanes, errors and the rest; when full the **oldest non-error** line goes first (C17: chatter never pushes a real error out), else the oldest error.
- `termLog` keeps the counters (per level, the last line, the channels) as lines arrive, so the shell bar and the Processes tab never walk the ring; listeners hear **at most one notification per animation frame**, however many lines a burst writes. `useTerminal` holds the drawer's UI state only (open, the four filters).
- Subscribes to `command.failed` itself (soft codes warn, the rest error). Announces `terminal.entry` with ids only — never the text.
- Counts the errors nobody has seen for the shell bar's badge: `errorSeq` (every error this session) minus the value acknowledged when the drawer last opened, closed or was cleared (`useUnseenErrors`).

## The log bridge

Installed once by the app shell (`installLogBridge`). It narrates, at **debug** unless something went wrong:

- every **successful command** from the kernel action log (name · source · plugin · duration · snapshot · undo; the bounded params as the detail) — failures are the service's, never twice;
- every **hub event** except the chatter (`SKIPPED_EVENTS`: `terminal.entry`, `command.dispatched` / `completed` / `failed`, `run.progress`, `canvas.changed`, `media.urlMinted`, `work.pendingChanged`, `worker.statusChanged`): runs created / changed state / finished, canvas opened / saved / edges, node statuses, ingest drops and probes, media probe hits and URL swaps, plugin activation / failure / disable / install (a failed activation is an error line), settings changes (**the key only, never a value**), theme, engine mode, the docs hub, the Studio pool, and a plugin's own events (namespace = tag, payload = detail, bounded to 2000 characters);
- **window errors and unhandled promise rejections**, with their stacks (the benign "ResizeObserver loop" notice lands at debug); a **React error boundary** around the canvas and the tabs writes render crashes here and offers "Reload this surface".

## What the plugin contributes

- Panel `terminal` in slot `shell-bottom` (a resizable bottom drawer, on every tab and on the project gate; the shell bar toggles it — with the plugin switched off the bar's button says so).
- Key surface `terminal.drawer` (`ctx.surfaces.register`, the drawer's root carries `data-surface="terminal.drawer"`) with no keys of its own: it extends the tab root, never the canvas, so after a click in the Terminal the canvas's Delete, arrows or F do nothing to the cards, while the tab's keys (Ctrl+T, Ctrl+B …) and Ctrl+Z (the tab's history) still work.
- Commands `terminal.toggle { open? }`, `terminal.clear` (the action log is separate and stays), and the filters — `terminal.setLevel { level }`, `terminal.setTopic { topic }`, `terminal.setChannel { channel }` (`all` | `core` | a plugin id), `terminal.setQuery { query }` (a case-insensitive substring over the text, the tag, the topic and the ids), `terminal.resetFilters` — plus **`terminal.read { limit, level?, topic?, query? }`**: the newest matching lines (up to 500) for an agent, exactly what a person sees.
- Per line: copy (message + detail), **Copy for AI** on warnings and errors (entry + last 5 actions + engine + version as JSON), the crosshair that shows the card on the canvas — the buttons sit at the row's right edge on hover. **Copy visible** copies the filtered lines. "Doc JSON" dispatches `docs.printJson`. The **Actions** chip swaps the body for the kernel action log.
- **The text**: the body reads like a terminal — black, monospace, 13 px — one line per entry, `HH:MM:SS.mmm │ LEVEL │ tag │ text`, and the detail (a stack, a payload) printed right under it, indented under the same bar: nothing to click open. A long detail shows its first 12 lines and a "… N more lines (copy the entry)" line; the copy buttons always carry the whole entry. Only the lines on screen are drawn, so a full ring costs what fits in the drawer. Levels colour the text (debug grey, info white, warn amber, error red). Too small on a 4K screen? Settings → Interface → Interface scale draws the whole app larger.

## Debugging recipes

- *A generation failed*: level **error** (or the shell bar's error chip), then the run id in the search box shows every line of that job — submit, polls, Google's reason.
- *"Is the API up?"*: topic **api** — the provider's requests, the agent gateway's calls.
- *What just happened on the Studio tab*: topic **studio**; on the Documents tab: **documents**.
- *What did the agent do*: channel **core** + search `agent`, or the Actions chip (source `agent`).

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The log SERVICE is module-evaluated and always on; only the drawer is the plugin | A disabled or failed Terminal plugin must never silence the narration (C17) | Moving the `command.failed` subscription into `activate` |
| The Terminal is a `shell-bottom` PANEL contribution above a core shell bar, on every tab and the gate | A bar on all tabs; the plugin keeps owning the drawer (disable = no drawer, the bar says so) while the bar is core chrome | A core Terminal; a tab; a canvas-only panel |
| ONE bridge module subscribes to `*` and the action log on the app's behalf; the service subscribes to `command.failed` only | "Log everything" must not depend on every call site remembering to log; the service's own rule (never `*`) stays | Sprinkling `term.*` everywhere; a second ring |
| The ring is 2500 and evicts the oldest NON-ERROR first | Chatter can never push a real error out; 2500 lines is a session, not a memory problem | A separate errors list; per-level caps |
| A line's TOPIC is derived from its tag at push (`topicOf`), never chosen by the writer | Every writer gets a topic for free; a wrong topic is one table row, not a call-site hunt | A `topic` argument on `term.*` |
| Successful commands are narrated from the ACTION LOG, not `command.completed`; failures stay with the service | The action log already holds the bounded, secret-scrubbed params and the snapshot flag; narrating both would double every failure | Subscribing to `command.completed` |
| `settings.changed` narrates the key only; payloads are bounded to 2000 characters | A value may be a secret (C30); a huge payload in a log line is unreadable | Logging values for non-secret keys |
| `terminal.entry` carries ids only, never the text | A wildcard listener must not become a second log | Full-entry payloads |
| `terminal.clear` never clears the action log | Audit data lives in the kernel | One clear for both |
| The filters are commands and `terminal.read` exists | I18, and an agent debugging the app needs the same view a person has | UI-only filters |
| An `ErrorBoundary` around the canvas and the tabs writes render crashes to the Terminal and offers "Reload this surface" | A render error must not blank the window with nothing in the log | A single boundary around the whole shell (the bar and the Terminal would die with it) |
| The log is a data service (`termLog`): two lanes, counters kept at push, one notification per frame; the drawer is WINDOWED with counted row heights (`termWindow.ts`) and memoized rows; the shell bar reads counters only | The old store copied the whole ring and re-rendered every line (details included) and re-measured the list for each new line, so the app slowed down with the session's age | A virtualization dependency (measured heights); a store with an entries array; per-line React updates |
| The body reads like a terminal: black, mono 13 px, `time.ms │ LEVEL │ tag │ text`, the detail printed under its line, the buttons on hover at the row's edge | Lines must be readable on a 4K screen and a detail must not cost a click | A stacked head / message layout with an expander; a pop-out window |
| "Copy for AI" bundles the entry, the last 5 actions, the engine and the version as JSON | One paste gives an agent everything it needs to diagnose the line | Copying the message alone |
| The drawer is its own key surface with no keys, extending the tab root | A click in the log (to copy a line, to search) must never turn Delete or an arrow into a card edit; the tab's keys and undo stay one press away | Leaving the drawer outside every surface (the last canvas click would keep the keys); extending the canvas |
| The Chromium "ResizeObserver loop completed" window error is logged at debug | A benign re-layout notice must not dominate the error counts | Filtering it out entirely |

## How to extend it

- A new panel elsewhere: `ctx.panels.add({ id, slot: "canvas-right" | "shell-bottom" | "canvas-bottom", component })`; new slots are a kernel change (`PanelSlot`).
- A new topic: add the tag → topic row in `TOPIC_OF_TAG` (`store.ts`) and the value to `TermTopic` / `TOPICS`.
- A new narrated event: a case in `narrateEvent` (`src/state/logBridge.ts`) — unknown events already land as debug lines with their payload.

