# 15. Settings, the Terminal, Processes, the Docs Hub and the debug HUD

## Purpose

This chapter covers the parts of B-Roll Canvas that let a person (or an agent) *configure*, *watch* and *understand* the app rather than make videos with it: the Settings tab, the Terminal drawer, the Processes tab, the Docs Hub tab, the debug HUD, the shell bar, toasts and the boot splash.

The goal is simple to state. Every knob must be declared once and reachable by a command, so the same door serves a human clicking a form and an agent calling the command bus. Everything the app does must be readable in one place, so a bug can be diagnosed without opening the browser's developer tools (the owner never opens them). Nothing money-related or secret may ever leak into an event, a log line or a snapshot. And a lag must have a number and a name, not a feeling.

We achieve this with five plugins and a handful of core shell modules. Settings is a plugin that renders *sections* other code registers; a plugin's own settings come from its manifest, and one declaration drives the form, the storage, the read-time accessor and the error message. The Terminal is an always-on log *service* (the module that stores lines) plus a plugin that contributes the bottom drawer; a single *log bridge* turns every command, event and window error into a line, so nobody has to remember to log. Processes reads the kernel's run registry and the durable run history. The Docs Hub bundles the handbook at build time and indexes each enabled plugin's docs, rendering markdown from tokens (never `innerHTML`). The debug HUD samples frames, counters and named spans and draws them as a game overlay on F8. The shell bar at the bottom is the Terminal's door on every tab; toasts carry at most one action button; the boot splash is painted by `index.html` before any JavaScript runs and handed over to React without a visible seam.

## Words you need

| Term | Meaning |
| --- | --- |
| Settings section | A card on the Settings tab. Any code registers one with `registerSettingsSection({ id, title, order, component })`; a plugin uses `ctx.settingsSections.add`. |
| SettingSpec | One declared setting: `{ key, type, label, description, required?, default?, options?, dangerous? }`. `type` is `string`, `number`, `boolean`, `enum` or `secret`. |
| Secret | A value that must never be shown or logged (an API key). It lives in the OS keychain inside the desktop app, or in a visibly unencrypted fallback elsewhere. |
| Dangerous setting | A setting whose one particular value needs a typed confirm word (`dangerous: { when, confirmWord, warning }`). Money paths use it; the word is `SPEND`. |
| The `kernel` pseudo-plugin | The id under which the app's own settings are declared (`kernel.theme`, `kernel.uiScale`, …). It is not a real plugin. |
| Log service | The module `src/plugins/terminal/store.ts`: `log`, `term`, the ring of lines, the filters. It is always on, even when the Terminal plugin is off. |
| Line | One Terminal entry: a time with milliseconds, a level, a tag, a topic, the text, an optional detail (a stack, a payload) and correlation ids. |
| Level | `debug`, `info`, `warn` or `error`. |
| Tag | Who wrote the line (`cmd`, `run`, `flow`, `library`, …). A free string. |
| Topic | Which part of the app a line is about (`api`, `generation`, `commands`, `runs`, `canvas`, …). Derived from the tag by `topicOf`, never chosen by the writer. |
| Channel | The plugin that wrote a line (the SDK stamps `pluginId` on every line a plugin logs), or `core`. |
| Ring | The bounded list of lines (2500). When full, the oldest *non-error* line goes first. |
| Log bridge | `src/state/logBridge.ts`: one module that subscribes to the action log, the event hub and the window, and writes Terminal lines for all of them. |
| Action log | The kernel's record of every dispatched command (name, source, duration, outcome, bounded params). The Terminal's "Actions" chip shows it. |
| Run | A unit of slow work with a kernel-guaranteed lifecycle (queued → running → done / failed / cancelled / interrupted). |
| History tail | The persisted finished runs of the open project, loaded 200 at a time into the Processes tab. |
| Docs index | The parsed list of every documentation page (frontmatter, headings with slugs, body) that search runs over. |
| Frontmatter | The `---` block at the top of a markdown page holding `name` and `description` (the Agent-Skills format). |
| Slug | The anchor id of a heading (`## How it works` → `how-it-works`). |
| Docs-as-skills | The mirror of each in-repo plugin's `docs/` into `.claude/skills/bcv-plugin-<id>/`, so one file serves the plugin folder, the Docs Hub and Claude Code. |
| HUD | The debug overlay (head-up display) in the top-left corner. |
| Span | Something that took time, by name (`perf.span(label, ms)`). The HUD lists the slowest names of the last ten seconds. |
| Busy | The worst lateness of a 100 ms heartbeat timer in the last second — how long JavaScript, layout or paint held the main thread. |
| Long task | A main-thread block over 50 ms, reported by the browser's `PerformanceObserver`. |
| Shell bar | The slim strip at the very bottom of the window, on every tab and on the project gate. |
| Toast | A small transient message at the edge of the window. It may carry one action button. |
| Boot splash | The loading screen shown while the app starts. |
| Interface scale | `kernel.uiScale`: how large the whole interface is drawn, in percent. |

## How it works

### The Settings tab

The Settings plugin (`src/plugins/settings/`) contributes one icon-only global tab. `SettingsView` reads the settings-section registry (`listSettingsSections`, sorted by `order` then title) and draws every section in its own card under the title the registry carries — a section component draws no title of its own. A sticky list on the left tracks the section nearest the reading line (a scroll spy) and jumps to a section on click. The content column is bounded so forms never stretch across a 4K window. A section registered by a plugin shows the plugin id next to its title.

```text
Settings tab
┌──────────────┬────────────────────────────────────────────┐
│ Left extra   │ [Left extra words]           (Documents)   │
│ Right extra  │ [Right extra words]                        │
│ Shortcuts    │ [Shortcuts]      the key editor            │
│ Interface    │ [Interface]      the interface scale       │
│ Dock items   │ [Dock items]     kernel.dockItems          │
│ Canvas nav.  │ [Canvas navigation] kernel.canvasInput …   │
│ Library hyg. │ [Library hygiene]            (library)     │
│ Generation   │ [Generation engine] (google-flow-nodes)    │
│ Plugins      │ [Plugins]  every plugin + its form         │
│ Agent        │ [Agent]    the gateway token               │
│ Theme        │ [Theme]    the picker                      │
│ ⚠ Danger     │ [Danger zone]  reset / forget secrets      │
└──────────────┴────────────────────────────────────────────┘
```

Who registers what:

| Section | Order | Registered by |
| --- | --- | --- |
| Left / Right extra words | 10 / 20 | the Documents slice (`src/docs/settingsSections.tsx`) |
| Shortcuts | 30 | `src/shortcuts/settingsSection.tsx` — every core key action and every plugin key action (`ctx.keys.register`) |
| Interface | 34 | `src/shell/InterfaceSettings.tsx` — the interface scale radio row |
| Dock items | 35 | `src/canvas/dockSettings.tsx` — Show checkboxes and up / down arrows over `kernel.dockItems` |
| Canvas navigation | 36 | `src/canvas/navSettings.tsx` — `kernel.canvasInput`, `kernel.smoothZoom`, `kernel.zoomSpeed`, plus the last gesture the canvas saw |
| Library hygiene | 40 | the Library plugin |
| Generation engine | 45 | the Google Flow provider plugin (the engine switch) |
| Plugins | 50 | the Settings plugin (`PluginsCard`) |
| Agent | 55 | the Settings plugin (`AgentSection`) |
| Theme | 60 | the Settings plugin (`ThemePicker`) |
| Danger zone | 90 | the Settings plugin (`DangerZone`) |

Every control in every section dispatches a command — `settings.set` for a value, `theme.set` for the theme, `plugins.enable` / `plugins.disable` for a switch. The sections own no logic.

### Declaring, storing and reading a setting

A plugin declares its settings once in its manifest (`contributes.settings: SettingSpec[]`). The plugin host hands that list to the settings service (`settingsService.registerSettings(id, name, specs)`) the moment the plugin is *registered* — before activation — so the Settings tab can show a form even for a disabled plugin. The app's own settings are declared the same way under the `kernel` pseudo-plugin in `src/state/settingsWiring.ts` (`theme`, `workerHash`, `dockItems`, `canvasInput`, `smoothZoom`, `zoomSpeed`, `uiScale`, `disabledCorePlugins`), and the Documents slice declares its one secret under `docs` (`openrouterApiKey`).

The service (`src/kernel/services/settings.ts`) keeps three things: the specs, the non-secret values (by storage key `<pluginId>.<key>`) and a cache of secrets it has read. Persistence is injected — IndexedDB in the app (`createIdbSettingsPersistence`), memory in tests — so the kernel never opens a database itself.

```text
manifest.contributes.settings ──► settingsService.registerSettings
                                        │
        ┌───────────────────────────────┼───────────────────────────┐
        ▼                               ▼                           ▼
  the FORM (SettingsForm)        the STORAGE                   the ACCESSORS
  one field per spec,            non-secret → broll-kernel     get / has / require
  secrets masked,                secret     → SecretStore       require throws
  dangerous → confirm box                                       CONFIG_MISSING
```

Reading: `ctx.settings.get(key)` answers a non-secret value (stored, else the default) and `undefined` for a secret. `ctx.settings.require(key)` answers secrets too and throws the one canonical error when a value is missing:

```text
KernelError { code: "CONFIG_MISSING",
              message: 'Weather needs "API key" to be set.',
              detail: "Set it in Settings → Plugins → Weather → API key. The node cannot run without it. (setting: weather.apiKey)" }
```

Changing: `settingsService.set` validates the value against the spec (`checkValue` — a string, a finite number, a boolean, one of the enum options, a non-empty secret), refuses a dangerous value without its word, writes it, then notifies `onChange` listeners and emits `settings.changed { pluginId, key }` — the key only, never the value. Anything that wants to follow a setting subscribes to that event; `armUiScale` in `src/shell/uiScale.ts` is the pattern.

Boot: `loadSettingsAndApply()` is the first boot step, so every value is in memory before anything can run. `settingsService.load()` never rejects: a failing secret read counts as unset and prints a warning.

### The form and the commands

`SettingsForm` renders one plugin's spec list. A boolean is a checkbox, an enum a select, a string or number a draft field that commits on blur or Enter (never per keystroke — each commit is a command and a live re-apply). A secret is a masked field that shows only "set" / "not set" with Set / Replace / Clear; while the secret store is the unencrypted fallback every secret field carries the warning "stored unencrypted — dev mode". A dangerous value opens a confirm box under the field: the warning text, an input for the word, Confirm and Cancel.

The commands (`src/commands/defs/settings.ts` and the plugin's `commands.ts`):

| Command | Agent-visible | What |
| --- | --- | --- |
| `settings.describe { pluginId? }` | yes | the specs, the non-secret values, and for each secret only whether it is set |
| `settings.get { pluginId, key }` | yes | a non-secret value; `{ set }` for a secret |
| `settings.set { pluginId, key, value, confirm? }` | yes | validated by the spec; refuses secrets; refuses a dangerous value unless the dispatch comes from the Settings tab (`source: "ui"`) |
| `secrets.set { pluginId, key, secret }` | no | stores a secret; the parameter is named `secret` so the action log masks it by name |
| `secrets.clear { pluginId, key }` | no | forgets one secret |
| `secrets.has { pluginId, key }` | yes | `{ set, secure }` |
| `settings.factoryReset { confirm: "RESET" }` | no | see below |
| `settings.clearSecrets { confirm: "FORGET" }` | no | forgets every secret of every plugin |
| `settings.listPlugins` | yes | every plugin's status, trust, origin and error — what the Plugins card shows |

### Secrets

`src/kernel/services/secrets.ts` defines the `SecretStore` interface (`has`, `get`, `set`, `delete`, `keys`, plus a `secure` flag). Two stores exist. Inside the desktop app `createTauriSecretStore(invoke)` calls the Rust `secret_*` commands, which use the OS keychain (Windows Credential Manager) under the service name `bcv/<pluginId>`; it is `secure: true`. Everywhere else `createIdbFallbackSecretStore` keeps plain values in the kernel database and is `secure: false`. `src/state/settingsWiring.ts` chooses between them by `isTauri`. A keychain cannot enumerate its keys, so the service clears secrets by walking the registered specs. A secret value leaves the service only through `require` — `get` answers `undefined`, `describe` answers a boolean, and `settings.changed` carries the key. When the fallback store holds any secret, `initApp` writes one `boot` warning line saying secrets are stored unencrypted.

### Dangerous settings and the SPEND word

The Google Flow provider declares `testMode` (default `true`) as `dangerous: { when: false, confirmWord: "SPEND", warning: "…" }`. Turning it off means real credits are spent. Three layers guard it: the form shows the confirm box and sends the typed word; `settingsService.set` refuses the value without the word; and `settings.set` refuses the value unless `cctx.source === "ui"`. The third layer exists because `settings.describe` hands the word to the form — for a program the word is a lookup, not a decision, so only a human at the Settings tab may flip it. The provider's activation carries a stored legacy value over copy-if-absent but never a `testMode = false`: spending never re-arms silently.

### The Plugins card

`PluginsCard` lists every registered plugin (`settings.listPlugins`) with its version, trust (`core` / `trusted`), origin (`bundled` / `appData`) and status (`active`, `failed` with the error code, message, detail and a Copy button, `disabled`, `registered`, `activating`), then its generated `SettingsForm`. A bundled plugin gets a Switch off / Switch on button unless it is essential (`ESSENTIAL_CORE_PLUGINS` holds only `settings`, because switching Settings off would remove the only place to switch anything back on); the choice persists in `kernel.disabledCorePlugins` and is applied at boot before activation, so a switched-off plugin registers but never activates and its nodes render as placeholders. An installed plugin (`plugins.list`) additionally shows a "needs consent" or "declined" badge, Review & enable…, Enable / Disable, Reload (deactivate, re-read the folder, import a fresh bundle) and Uninstall… (an inline panel: a checkbox to forget its secrets and type-the-id; Cancel really cancels; a folder that cannot be deleted toasts the path). A broken installed folder is listed with its problem. The header offers Install plugin… (a folder) and Install .zip… in the desktop app; the browser says it has no file system. Anything declared with specs under an id that is not a plugin (the Documents secret) gets a card marked "app · not a plugin yet". The `kernel` pseudo-plugin gets no generated form: its values are edited by their own sections, or by `settings.set` (`workerHash` has no form at all).

`ConsentOverlay` is mounted once at the shell (`ctx.ui.overlay`). It appears whenever an installed plugin's current version was neither accepted nor declined, or on demand from a Review… button (`reviewPlugin(id)`). It lists the exact contributions the manifest declares (tabs, node types, themes, settings with secrets marked, commands, docs) and states plainly that an installed plugin is arbitrary code. Only the "Not now" button records a decline (per version); clicking the backdrop or pressing Escape merely snoozes the screen for the session, so an accidental click never burns the one-time ask.

### The Agent section

`AgentSection` shows the MCP gateway's status, the per-launch bearer token, a ready `claude mcp add --transport http broll-canvas http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"` snippet, Copy buttons and a "Check gateway" probe. The token reaches this panel only through the `get_agent_info` invoke — never an event, a log line or storage. The health probe runs in Rust (`agent_selftest`) because a webview fetch to `127.0.0.1` is cross-origin with no CORS answer and would always look failed. In the browser build the section says the gateway needs the desktop app.

### The Interface scale

`kernel.uiScale` is an enum (`100`, `125`, `150`, `175`, `200`). `InterfaceSection` is one radio row committing through `settings.set`. `applyUiScale` in `src/shell/uiScale.ts` clamps the value (`scaleOf`, 50–300), and in the desktop app calls `getCurrentWebview().setZoom(factor)` — the WebView's own zoom, the same thing Ctrl + plus does in a browser, so text, icons, panels, the Terminal and the HUD scale together while the canvas's own zoom stays what it was; in a plain browser (or when the WebView call throws, with a warning line under the `settings` tag) it sets CSS `zoom` on the root element. `armUiScale()` applies the stored value right after the settings load, inside `initApp`, and follows `settings.changed` for `kernel.uiScale`. The zoom guard still blocks the wheel and Ctrl + / − from changing the page zoom; the setting is the one door.

### The theme picker

`ThemePicker` is a select over the theme registry (`listThemes`, built-in and plugin themes alike, the plugin id in brackets). Choosing one dispatches `theme.set { id }`, which applies the token map, remembers it as `kernel.theme` and emits `theme.changed`. The remembered theme is applied at boot right after the settings load, while the splash still covers the shell.

### Factory reset and the secrets reset

The Danger zone asks twice (the first dialog names everything that goes), then dispatches `settings.factoryReset { confirm: "RESET" }`. The handler removes every `bcv:*` preference from `localStorage`, clears the action log, resets the run registry, flushes and stops the history writer (its queued writes would otherwise re-open the kernel database mid-delete), clears every non-secret setting, then deletes every registered database through the one list in `src/kernel/services/databases.ts` — connections closed first, a blocked delete reported honestly — and finally the page reloads. Secrets survive on purpose: `withSecretsPreserved` writes the cached secrets back afterwards, because in the browser build the fallback store lives inside the database that was just deleted. Forgetting secrets is its own button and its own command, `settings.clearSecrets { confirm: "FORGET" }`.

#### Life of "the user turns test mode off"

1. On the Generation engine section the user unticks "Test mode (free models)". `Field.set(false)` sees `spec.dangerous.when === false` and no word, so it stores `pending = false` and shows the confirm box with the warning.
2. The user types `SPEND` and clicks Confirm. The form dispatches `settings.set { pluginId: "google-flow-nodes", key: "testMode", value: false, confirm: "SPEND" }` with `source: "ui"`.
3. The command handler checks the spec: it is dangerous, the value is the dangerous one, the source is `ui` — allowed. `settingsService.set` re-checks the word, writes `google-flow-nodes.testMode = false` to the kernel database and emits `settings.changed { pluginId, key }`.
4. The provider's `watchFlowSettings` listener re-applies its runtime config; the log bridge writes `settings │ google-flow-nodes.testMode changed` (no value); the action log records the command with its params.
5. An agent that dispatches the same command with the same word gets `REJECTED`: "can only be set to false from the Settings tab".

### The Terminal

The Terminal is two things. The *service* is the log `termLog` (`src/plugins/terminal/log.ts`: the ring of lines, its counters, one notification per animation frame) behind the public API in `src/plugins/terminal/store.ts`: the zustand store `useTerminal` holding the drawer's UI state only (the filters, the `open` flag, the badge's acknowledgement), plus the writers `log(tag, text)` and `term.debug | info | warn | error(tag, text, detail?, ctx?)` and `term.withCtx(ctx)` for a whole narrated flow. It is module-evaluated and always on; disabling the Terminal plugin removes the drawer, never the narration. The *plugin* (`src/plugins/terminal/`) contributes the drawer as a `shell-bottom` panel and eight commands.

Every `push` stamps the line: an id, the time with milliseconds (`stamp()`), `ts`, the level, the tag, the topic (`topicOf(tag)` through `TOPIC_OF_TAG`; an unknown tag lands under `app`), the text, the detail and the correlation ids (`pluginId`, `runId`, `nodeId`, `commandId`, `canvasId`). It then emits `terminal.entry { id, level, tag }` — ids only, never the text, so a wildcard listener cannot become a second log. The red badge on the shell bar is `errorSeq - ackErrorSeq`: `errorSeq` counts every error pushed this session (it survives a clear), and opening or closing the drawer (or clearing it) sets `ackErrorSeq` to it. The `open` flag persists per machine under `bcv:terminal-open`.

The ring (`MAX = 2500`) is two circular lanes, `errors` and `others`, each O(1) to push and shift: below the cap nothing goes; at the cap the oldest non-error line goes; only when every line is an error does the oldest error go. Chatter can never push a real error out. The counters (per level, `errorSeq`, the last line, the channels) are kept at push, evict and clear, so the shell bar and the Processes tab read them in O(1); `termLog.entries()` merges the two lanes once per version. The drawer is windowed (`termWindow.ts`): every row's height is counted from its text (monospace, `TERM_LINE_H` = 18 px, character wrapping, a detail capped at `DETAIL_MAX_LINES`), only the rows on screen render as memoized `TermLine`s, the autoscroll writes the counted total height instead of reading the layout, and a view scrolled up keeps its top line in place while older lines leave the full ring (`anchorAt` / `anchoredScrollTop`; the body's own `overflow-anchor` is off because the spacers would fight it).

The service subscribes to one event itself, `command.failed`: a code in `SOFT_CODES` (`BAD_PARAMS`, `NOT_FOUND`, `REJECTED`, `NOT_READY`, `NO_SELECTION`, …) is "the caller got it wrong" and warns; every other code is an error. Both carry the error's detail and the command's ctx.

### The log bridge

`installLogBridge()` in `src/state/logBridge.ts` runs once at module evaluation of the app shell and subscribes to three seams:

```text
 action log ──(successful entries)──► narrateAction ──► debug "cmd" line
                                        name · source · plugin · ms · snapshot · undo:<kind>
                                        detail = the bounded params
 event hub "*" ──(every event)───────► narrateEvent ──► one line per event
                                        except SKIPPED_EVENTS
 window error / unhandledrejection ──► error "app" line with the stack
```

`SKIPPED_EVENTS` holds the events that have their own narrator or fire many times a second: `terminal.entry` (the loop), `command.dispatched` / `completed` / `failed`, `run.progress`, `canvas.changed`, `media.urlMinted`, `work.pendingChanged`, `worker.statusChanged`. `narrateEvent` knows the kernel's events (runs created / moved / finished, canvas opened / saved / edges, node statuses, ingest drops and probes, media probe hits and URL swaps, plugin activated / failed / disabled / installed, `settings.changed` as the key only, theme, engine mode, the docs hub, the Studio pool); any other event — a plugin's own — lands as a debug line whose tag is the namespace and whose detail is the payload, bounded to 2 KB by `bounded`. Every line is `debug` unless it says something went wrong: a failed run warns, a failed plugin errors. Failures of commands are the service's, so they never appear twice. A `ResizeObserver loop` window error is benign (the browser re-lays the frame out) and lands as debug.

The bridge also feeds the HUD: `perf.count("hubEvents")` per event and `perf.span(name, durationMs)` per command.

### The drawer

`TerminalPanel` is a resizable drawer (height under the `terminal-h` key in `useApp.inspectorW`, 140 px to 70 % of the window) above the shell bar, on every tab and on the project gate. Its head shows the line count ("N of M" while a filter narrows), Copy visible (every filtered line with its detail), Doc JSON (`docs.printJson`), Clear (`terminal.clear`) and Close (`terminal.toggle { open: false }`). Its filter row holds the level chips (All / Debug / Info / Warn / Error with the error count), the topic select, the channel select (shown once a second channel has written), the search box (a draft that commits to `terminal.setQuery` after a 220 ms pause) and Reset (`terminal.resetFilters`). The Actions chip swaps the body for the action log. Autoscroll holds only while the user is pinned to the bottom.

The body reads like a terminal: black (`--term-bg`), monospace, one `<pre>` per line —

```text
14:02:07.318 │ DEBUG │ cmd        │ canvas.moveNodes · ui · 3 ms · snapshot · undo:internal
             │      {"ids":["n_8f2"],"dx":40,"dy":0}
14:02:09.004 │ WARN  │ cmd        │ gen.run failed: The generator has no prompt.
14:02:11.771 │ ERROR │ app        │ Uncaught error: Cannot read properties of null
             │      at FlowCanvas.tsx:412:9
```

— the level padded to five columns (`levelCol`), the tag cut or padded to ten (`tagCol`), a plugin's id before the text, and the detail printed right under the line, indented under the same bar (`detailLines` in `termWindow.ts`: the first 12 lines, then a "… N more lines" line). Nothing needs a click to open. Levels colour the text: debug grey, info white, warn amber, error red. On hover, three buttons appear at the row's right edge: the crosshair (a line that carries a `nodeId` is a link — click centres that card on the canvas through `pendingFocus` and `view.set`), Copy for AI on warnings and errors (the entry, the last five actions, the engine banner, the app version and the time as JSON), and Copy (message + detail via `formatEntry`, which appends the correlation ids). `copyText` falls back to a hidden textarea when the clipboard API refuses.

`visibleEntries` is a pure function of the state: level AND channel AND topic AND search (`entryMatches` looks at the text, the tag, the topic and the ids — never the detail).

### The filters as commands, and `terminal.read`

Every filter is a command so an agent debugging the app has the same view a person has: `terminal.setLevel { level }`, `terminal.setTopic { topic }`, `terminal.setChannel { channel }`, `terminal.setQuery { query }`, `terminal.resetFilters`, plus `terminal.toggle { open? }` and `terminal.clear` (the action log is separate and never cleared by it). `terminal.read { limit, level?, topic?, query? }` answers the newest matching lines (at most 500), using the drawer's current filters unless overridden. The log never carries secrets, so neither does the read.

### The Actions panel

`ActionsPanel` lists the last 200 commands newest first — time, source (an agent's action wears the ⚡ badge), name, duration, outcome — with an Undo button on the most recent snapshotted entry of the open canvas (undo is last-in-first-out and the tooltip says so) and a Save recipe… bar that dispatches `recipes.save { name, count }`.

### The engine chip

`EngineChip` (`src/plugins/gen-kit/EngineChip.tsx`) is the one read-only badge saying where pixels come from: the active provider's name or "Placeholder". It re-renders on `engine.modeChanged` and clicking it opens the Settings tab; the switch itself lives in the provider's section behind the credit-spend confirm. The shell bar and the Processes tab mount it.

### The error boundary

`ErrorBoundary` (`src/shell/ErrorBoundary.tsx`) wraps the canvas and the active tab separately. A render crash writes `The <name> crashed while rendering: …` with the stack and the component stack to the Terminal and shows a small card with "Reload this surface". The shell bar and the Terminal stay up, so the crash can be read and copied.

### The shell bar

`ShellBar` (`src/shell/ShellBar.tsx`) is the bottom of `.app-shell` on every tab and the gate: the Terminal toggle (with the unseen-error badge while closed; disabled with an explanation when the Terminal plugin is off — `hasCommand("terminal.toggle")`), the live error and warning counts (a click opens the drawer on that level), the last line the app wrote (a click opens the drawer on all levels), "processing N…" while work is pending, the engine chip and the app version.

#### Life of "a command fails"

1. The user presses Run on a generator with an empty prompt. The bus dispatches `gen.run`; the handler throws `KernelError("BAD_PARAMS", …)`.
2. The bus records the failed entry in the action log and emits `command.failed { name, error }` with the ctx.
3. The service's subscription sees `BAD_PARAMS` in `SOFT_CODES` and pushes a `warn` line under the `cmd` tag (topic `commands`), the error's detail as the detail, the ctx attached.
4. The bridge's action-log subscription sees the entry but `narrateAction` returns `null` for a failure — no second line.
5. The shell bar's warning chip ticks up; if the drawer is closed nothing else changes (only errors bump the badge). The user clicks the chip: `terminal.toggle { open: true }` then `terminal.setLevel { level: "warn" }`.
6. Copy for AI on that line copies the entry, the last five actions, the engine banner and the version as one JSON blob.

### The Processes tab

The Processes plugin (`src/plugins/processes/`) contributes one global tab and no commands of its own; every button dispatches a kernel command. `ProcessesView` reads the run registry through one cached snapshot (`useSyncExternalStore` over `snapshot()`, invalidated by `invalidateRuns`, which `activate` subscribes to `run.*` through `ctx.events` — so deactivating the plugin unsubscribes). A tick (`useTick`) refreshes elapsed times and stall detection every second while something is active and every two seconds otherwise (the Media card moves without runs).

```text
┌ Engine ┐ ┌ Generation queue ┐ ┌ Ingest ┐ ┌ Busy counter ┐ ┌ Media ┐ ┌ Terminal ┐
│ chip   │ │ N running        │ │ probes │ │ in flight    │ │ URLs  │ │ lines    │
└────────┘ └──────────────────┘ └────────┘ └──────────────┘ └───────┘ └──────────┘
Active runs      run · kind · [card] · status · waited · elapsed · progress · [Cancel]   [Cancel all]
Recently finished  (the registry's ring, 30 shown)
Workers          worker (kinds) · pid · state · cpu · rss · restarts · uptime · [Kill]
History          all | done | failed | cancelled | interrupted   (50 rows + Show more)
Last actions     the newest 12 action-log entries
```

The cards read kernel instruments only: `queueStats()` (running / waiting), `ingestStats()` (probes pending; not cancellable), `queuePending` (the busy counter the shell bar shows), `mediaService.stats()` (object URLs, estimated blob bytes, video slots and their peak, probe- and URL-cache hits, foreign URLs, WebGL contexts — must read 1 — the LUT bake and frame times, graded thumbs) and the Terminal's line and action counts.

A `RunRow` shows the label, the kind (the plugin id on hover), a card button (`showNode`: switch to the run's canvas with `workspace.switchCanvas` if needed, then `view.set`, then `pendingFocus`), the status, the waited and elapsed times, the progress note or the error message, and Cancel (`run.cancel { runId }`) while the run is cancellable. `stalled` is derived at read time (running with no heartbeat for two minutes); `unresponsive` is a stored flag from the worker supervisor's heartbeat verdict — both wear the same yellow badge, neither is a status. Cancel all dispatches `run.cancelAll`. At most 50 active and 30 recent rows draw.

`WorkersSection` lists the OS worker processes from `src/worker/workersStore.ts` (worker id and version, the task kinds it answers, pid, state, CPU, RSS, restarts, uptime) with a Kill button dispatching `worker.kill` — the supervisor restarts the worker fresh. Desktop only; the browser shows the honest empty state.

`HistorySection` shows the open project's durable tail. `historyTail.ts` is a tiny module store: `loadHistoryTail(projectId)` runs on `canvas.opened` (deduped by project — a canvas switch inside a project fires it too) and reads the newest 200 rows through the history service; `appendFinished` keeps it current on `run.finished` without re-reading IndexedDB; runs that finish while the tail is loading are buffered and merged. `run.show { runId }` (a result card's "Show run") opens the tab and highlights the run through `pendingRunReveal`; `ensureRunVisible` fetches a run that sits beyond the loaded tail, but never a foreign project's run. The service keeps 2000 finished runs per store (`HISTORY_CAP`), oldest dropped first; the empty state tells the whole truth (200 load into the panel, 2000 survive restarts).

### The Docs Hub

The Docs Hub plugin (`src/plugins/docs-hub/`) contributes one global tab (`docs-hub` — the id `docs` belongs to the Documents tab), three commands and one index over four source kinds:

```text
docs/handbook/**/*.md   ──┐  import.meta.glob(?raw, eager)     bundled at BUILD time
docs/design/*.md        ──┤  (frozen inside the app bundle)
src/plugins/*/docs/**/*.md ┘  only ACTIVE plugins with contributes.docs
<appData>/plugins/<id>/docs ── readInstalledDocs()  (injected reader; enabled + consented only)
                │
                ▼
      buildIndex(sources) ──► DocEntry[] (frontmatter, title, headings, body)
                │
                ▼
      groups: Kernel handbook first, then one group per plugin (version badge), index.md first
      docsHub.indexed { count, groups }   (counts and titles only)
```

`sources.ts` holds the three build-time globs (`HANDBOOK`, `DESIGN`, `PLUGIN_DOCS`; the patterns must stay static literals) and the injected reader for installed plugins. `configureInstalledDocsReader` is called by `src/plugins/installedWiring.ts` so the plugin never imports the installed-plugins wiring; the reader applies `docsEligible` — the manifest declares docs, the folder has no problem, the record is enabled and the consented version equals the current version. `reindex` runs at activation and on every `plugin.*` event; a generation counter drops a reindex that a newer one overtook during the disk read.

The kernel half, `src/kernel/docs/docsIndex.ts`, is pure and DOM-free: `parseFrontmatter` reads the `---` block as plain `key: value` lines (no YAML dependency), `extractHeadings` scans `#`–`####` outside fenced code and gives duplicate slugs `-2`, `-3`, `slugify` makes GitHub-style anchors, `buildIndex` takes the title from frontmatter, else the first H1, else the file name, `searchDocs` scores a token match (title 5, description 3, a heading 2 — remembered as the scroll target — name 2, body 1; the snippet is the text around the first body match, else the description), and `resolveDocLink` turns a link inside a page into an entry (`#anchor` → same page; `x.md`, `./x.md`, `../y/x.md` → the entry whose path matches relative to the current page; anything with a scheme → `null`).

Rendering is `render.tsx`: `marked` only *lexes* the markdown into tokens; `markdownToTree` walks that tree into plain `{ tag, props, children }` nodes (pure, tested in Node) and `MarkdownView` turns them into React elements. Raw HTML tokens become visible text, so a document can never inject a script — safe by construction, no sanitizer to trust. Images render as their alt text. Every link goes through `onLink`: an in-hub target opens in place (scrolled to its slug), an external `http(s)` link is copied to the clipboard with a toast (the desktop shell has no browser-opener permission and none is widened for a hyperlink), anything else toasts "No page for … here".

`DocsHubView` draws the sidebar (the search box; while a query is typed, the hits with their group and snippet; otherwise the groups with a book or puzzle icon and the version badge) and the page (the frontmatter description on top, then the body). The store (`store.ts`) is a hand-rolled pub/sub whose state object is replaced wholesale on every `setDocsHub`.

Commands: `docsHub.search { query, limit? }` (agent-visible: the ids feed `docsHub.open`), `docsHub.open { id, slug? }` (selects the page, sets `pendingSlug`, dispatches `view.set`), `docsHub.reindex {}`.

#### Life of "search the docs"

1. The user types `keychain` in the sidebar box. The view calls `searchDocs(entries, "keychain")` and stores the hits.
2. The handbook's settings page scores 3 (its description mentions the keychain) + 1 (its body does) = 4 and carries no slug, because none of its headings mentions the word; a page whose heading matched would add 2 and remember that heading. The hits list best first, each with its group and a snippet cut around the first body match.
3. The user clicks the first hit. `select(id, slug)` sets `selectedId` and `pendingSlug`; on the next render the body scrolls to the heading when the hit carried a slug, else to the top.
4. An agent does the same with `docsHub.search { query: "keychain" }` and `docsHub.open { id, slug }`.

### Docs as skills

`scripts/sync-skills.mjs` mirrors every in-repo plugin's `docs/` into `.claude/skills/bcv-plugin-<id>/`: `index.md` becomes `SKILL.md` with the `<!-- AUTO-SYNCED from src/plugins/<id>/docs/index.md … -->` marker inserted right after the frontmatter, and `docs/references/*` is copied. Only a folder whose `SKILL.md` carries the full marker prefix is ever overwritten or deleted, so a hand-written skill is untouchable by the tool. The pre-commit hook runs the writer and stages the mirrors; `npm run check` runs `--check`, which writes nothing and fails on a missing, stale or orphaned mirror. One file therefore serves the plugin folder, the Docs Hub and Claude Code — edit the plugin's `docs/`, never the mirror.

### The debug HUD

`src/debug/perf.ts` is the sampler. `PerfSampler.start()` (idempotent) runs one `requestAnimationFrame` loop that records every frame boundary, a 100 ms heartbeat timer that records its own lateness, a one-second timer that folds everything into a `PerfSnapshot`, and a `PerformanceObserver` for `longtask` entries when the browser has it. Counters arrive from outside through `perf.count(what)`: the canvas store calls `perf.count("storeUpdates")` on every change, the bridge `perf.count("hubEvents")` on every event, the controller `perf.count("saves")` on every autosave. Spans arrive through `perf.span(label, ms)`: the bridge names every command with its duration, the controller names `canvas.loadDoc` and `canvas.open (wall)`, the Studio names `studio.refreshPool`, `LodContext` names `lod flip: cards → boxes` and back, and the observer names each `long task`. Nothing under 4 ms is kept, at most 400 spans are, and `foldSpans` answers the worst per name inside the last ten seconds (`SLOW_WINDOW_MS`), worst first. The maths (`foldFrames`, `foldSpans`) is pure and tested; the DOM parts are guarded so the module imports in Node.

`DebugHud.tsx` mounts at the top of the app shell and renders only while `useApp.debugHud` is on; it starts the sampler on show and stops it on hide, so the sampler costs nothing when the HUD is off. It is a game overlay: fixed top-left over everything, 14 px monospace, each value coloured green / amber / red by two thresholds (`tone`) — never a coloured background, so a red number stays readable — and one `setState` a second.

```text
fps 58   frame 16.9ms   worst 41.2ms   slow 1   busy 12.0ms   long 0   ▁▂▁▁▃▁▁▁█▁▁   ×
store/s 61   events/s 4   saves 0   heap 412MB   dom 3120   media 1
nodes 24 · 31e   zoom 62%   ingest 0   peaks 3   drag yes
slowest 10s   canvas.loadDoc 212ms   long task 88ms ×2   lod flip: boxes → cards 31ms   canvas.moveNodes 9ms ×40
```

Row one is the frame: fps, the average frame time, the worst frame, frames over 33 ms (a visible hitch each), busy, long tasks (count × the longest), and `FrameGraph` — a 180 × 30 canvas with one bar per frame of the last second, green under 17 ms, amber under 33, red above, with a line at 16.7 ms (60 fps). Row two is the app: store updates, hub events and autosaves per second, the JS heap (Chromium only), DOM elements, mounted `<video>` / `<audio>` elements (each a decoder). Row three is the canvas: cards and edges, the zoom (on the canvas tab), files being probed, waveforms decoded this session, whether a drag / pan / zoom is in flight. Row four is the slowest-10 s list of named spans.

Reading it: a low fps with a *low* busy means the GPU or the compositor is the bottleneck (big pictures, filters); a low fps with a *high* busy means JavaScript is, and the slowest row says which command or phase. The rule for new code: name a heavy phase with `perf.span`, never a `console.time`.

The key is F8 (`debug.toggleHud` in the keymap; `useShortcuts` handles it first, on every tab, even inside a text field, because a debug overlay is chrome, not editing). `debug.perf` answers the last snapshot as numbers plus the slowest spans for an agent (zeros until the HUD has been on for a second, and `running` says whether the sampler is live).

#### Life of "the canvas stutters while panning"

1. The user presses F8. `debug.toggleHud` flips `useApp.debugHud`; `DebugHud` mounts and calls `perf.start()`.
2. One second later the first snapshot arrives: fps 31, busy 48 ms (red), long 2×70 ms, and the slowest row reads `long task 70ms ×2` and `canvas.moveNodes 38ms ×22`.
3. Busy is high, so JavaScript is the cost; the named span points at the move command. The user (or an agent through `debug.perf`) now has a name to look for in the Terminal — `terminal.setQuery { query: "moveNodes" }` shows every dispatch with its duration.
4. Had busy been low with the same fps, the cause would be GPU-side (a filter, a large picture) and no span would name it.

### Toasts

`useApp.toast(text, action?)` appends a toast (at most four live at once — the newest three plus the new one) and schedules its dismissal: 2.6 s for a plain message, 6 s for one carrying a `ToastAction { label, run }`, so the button is reachable. `Toasts` (`src/canvas/Toasts.tsx`) draws them; clicking the button dismisses the toast and runs the action. The duplicate-request hint ("You generated this exact request before — Show it") is the standing example. A toast carries one button, never two.

### The boot splash

`index.html` paints the splash before a single byte of the bundle arrives: a `#splash` element with the `.boot` classes and the Graphite colours written out by hand (an HTML file cannot read CSS variables that do not exist yet), so the window is never white. The moment React mounts, `BrollCanvasApp` removes `#splash` and renders `<BootSplash />` with the same class names, so the handoff is invisible. The boot chain runs seven contained steps — settings, theme, installed plugins, plugins, app, agent bridge, worker bridge (`BOOT_STEPS`) — and each sets `useApp.bootStage`, which turns the bar determinate and names the step. A step that throws writes a `boot` error line and toasts `Boot: <step> failed — see the Terminal`, and the chain moves on with defaults; `ready` lifts the splash either way.

## Decisions

### Settings

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Settings tab renders sections from a kernel registry; any code registers one, a plugin through `ctx.settingsSections.add`. | Several sections belong to slices that are not plugins (Documents, shortcuts, the shell); a tab that imports them all would couple everything to Settings. | A hard-coded list in the tab; converting every slice to a plugin first. |
| A section component draws no title; the tab draws the registry's title, with the owning plugin id beside it. | One look for every card; the reader sees who owns a section. | Each section styling its own head. |
| One `SettingSpec` list per plugin drives the form, the storage, the accessors and the error message. | Four hand-written copies of "what settings exist" would drift; the form is generated, never hand-written. | A settings React component per plugin; a schema separate from the manifest. |
| Specs are registered at plugin registration, before activation. | Settings must show a disabled or failed plugin's form so its problem can be fixed. | Registering inside `activate`. |
| Settings persistence and the secret store are injected into the kernel service. | The kernel never opens a database itself; tests use the in-memory pair. | The service importing IndexedDB. |
| `settings.changed` carries `{ pluginId, key }`, never the value. | A value may be a secret; the log bridge narrates the event verbatim. | Carrying non-secret values. |
| `get` answers `undefined` for a secret; only `require` returns one, to the executor that needs it. | A secret value must have exactly one way out of the service. | A `getSecret` accessor. |
| `require` throws `CONFIG_MISSING` with the Settings path and the setting key in the detail. | The user reads exactly where to fix it; agents get a stable code. | A generic "not configured" error. |
| Text and number fields edit a draft and commit on blur or Enter. | Each commit is a command plus a live re-apply; an empty number field must not commit `0`. | Per-keystroke commands. |
| A dangerous value needs its typed word AND `source: "ui"`. | For a human the word is a slip-guard; for an agent that can read `settings.describe` it is a lookup — a money path needs a human. | Hiding the word from `describe` (the form needs it); a separate confirm-token flow. |
| Only the Settings tab may set a dangerous value; `engine.setMode` to flow with test mode off demands the same word. | One rule for every money switch. | A confirm on every engine switch (placeholder is free). |
| Test mode defaults to `true`; a stored legacy `testMode = false` is never carried over. | Spending never re-arms silently; the word is typed once more. | Carrying every legacy value blindly. |
| `secrets.set` takes `{ secret }`, not `{ value }`. | The action log masks parameters by name; `value` would land in clear. | A per-command redaction list on the command spec. |
| Secrets are set only by the UI (`secrets.set` / `secrets.clear` are not agent-visible); agents may ask `secrets.has`. | An agent must never hold or place a key. | Agent-settable secrets with masking. |
| The OS keychain inside the desktop app; an unencrypted fallback that warns on every field elsewhere. | The browser demo has no keychain and must still work honestly. | Refusing secrets in the browser. |
| The keychain adapter answers `keys()` as empty; secrets are cleared by walking the specs. | A keychain cannot enumerate a service's keys. | Keeping a shadow key list in the database. |
| `settingsService.load()` never rejects; a failing secret read counts as unset with a warning. | A Credential Manager error or a blocked database must not leave the app on the splash. | Failing loud and stopping boot. |
| Settings load is the first boot step. | Every value must be in memory before any job can run. | Loading lazily on first use. |
| The factory reset is a command behind the word `RESET`, dispatched after two dialogs. | An action-log entry and a test can reach it; the word makes an accidental dispatch harmless. | An inline `onClick` that deletes. |
| The reset keeps secrets, in the keychain and in the fallback (written back after the delete). | A reset that forgot API keys would be a trap; the fallback lives in the deleted database. | One confirm for everything. |
| Forgetting secrets is a separate command behind `FORGET`. | The two intentions differ; each gets its own confirm. | A checkbox on the reset dialog. |
| The reset flushes and stops the history writer before deleting databases. | Queued history writes would re-open the kernel database mid-delete and re-persist ghosts. | Deleting first and hoping. |
| Databases are deleted through the one registered list, connections closed first, "blocked" reported. | A hand-typed array missed stores; a blocked delete mistaken for done leaves data behind. | A hard-coded array of names. |
| Core plugins can be switched off from the Plugins card; the choice persists in `kernel.disabledCorePlugins` and applies before activation. | Disabling a provider to see placeholders needs a UI door; a switched-off plugin must still show in Settings. | A code-level set only. |
| The Settings plugin itself is essential and cannot be switched off. | It is the only place to switch anything back on. | Letting every plugin be disabled. |
| Consent is per version; only the "Not now" button records a decline; backdrop and Escape snooze for the session. | A new version may ask for new contributions; an accidental click must not burn the one-time ask. | Consent once per id forever; dismiss-on-click as a decline. |
| The consent screen lists the exact declared contributions and says an installed plugin is arbitrary code. | The reader decides with the facts; installed plugins are full-trust. | A vague "allow this plugin?" prompt. |
| Uninstall is one inline panel: the secrets checkbox and type-the-id; Cancel really cancels. | A chain of dialogs loses the reader; a plain Cancel must not delete anything. | Three stacked confirm dialogs. |
| The Agent section shows the token visibly, copyable, with the `claude mcp add` snippet; the token arrives only as an invoke result. | The token exists to be pasted; it must never ride an event, a log or storage. | A masked token field. |
| The gateway health check runs in Rust. | A webview fetch to `127.0.0.1` is cross-origin with no CORS answer and always looks failed. | A `fetch("/health")` from the page. |
| The interface scale is a kernel setting applied as the WebView's own zoom, CSS zoom in a browser. | A 4K screen at 100 % makes 11 px chrome unreadable; the WebView zoom scales everything together while the canvas's zoom stays. | Per-panel font settings; CSS zoom on the root in the desktop app (React Flow's pointer maths under a zoomed root is not to be trusted). |
| `armUiScale` runs right after the settings load, inside `initApp`. | Nothing should be drawn at the wrong size first. | Applying it when the Settings tab opens. |
| The theme picker dispatches `theme.set`; the choice is the `kernel.theme` setting. | One command, one storage, `theme.changed` for everyone. | The picker writing the DOM directly. |
| Every Settings control dispatches a schema'd command (I18). | The same door serves a person and an agent; the action log sees every change. | Direct store writes from a form. |

### Terminal and log bridge

| Decision | Why | What we rejected |
| --- | --- | --- |
| The log service is module-evaluated and always on; only the drawer is the plugin. | A disabled or failed Terminal plugin must never silence the narration. | Moving the `command.failed` subscription into `activate`. |
| The Terminal is a `shell-bottom` panel above a core shell bar, on every tab and the gate. | The drawer belongs to the plugin (no plugin, no drawer, the bar says so) while the bar is core chrome. | A core Terminal; a Terminal tab; a canvas-only panel. |
| One bridge module subscribes to `*` and the action log on the app's behalf; the service subscribes to `command.failed` only. | "Log everything" must not depend on sixty call sites remembering to log. | Sprinkling `term.*` everywhere; a second ring. |
| The ring holds 2500 lines and evicts the oldest non-error first. | Chatter can never push a real error out; 2500 lines is a session, not a memory problem. | A separate errors list; per-level caps. |
| A topic is derived from the tag at push, never chosen by the writer. | Every writer gets a topic for free; a wrong topic is one table row, not a call-site hunt. | A `topic` argument on `term.*`. |
| Successful commands are narrated from the action log; failures stay with the service. | The action log already holds the bounded, secret-scrubbed params and the snapshot flag; narrating both would double every failure. | Subscribing to `command.completed`. |
| `settings.changed` narrates the key only; every payload is bounded to 2 KB. | A value may be a secret; a 4 MB payload in a line is unreadable. | Logging values for non-secret keys. |
| Soft error codes warn; every other code errors. | "The caller got it wrong" is not "something broke"; the badge must mean something. | Every failure an error. |
| `terminal.entry` carries ids only, never the text. | A wildcard listener must not become a second log. | Full-entry payloads. |
| `terminal.clear` never clears the action log. | Audit data lives in the kernel (C17). | One clear for both. |
| The filters are commands and `terminal.read` exists. | An agent debugging the app needs the same view a person has (I18). | UI-only filters. |
| The search box commits after a 220 ms pause. | A filter per keystroke over 2500 lines is wasted work. | Filtering on every keystroke. |
| Search covers the text, the tag, the topic and the ids — never the detail. | The detail can be kilobytes; it is printed under the line anyway. | Searching everything. |
| The body reads like a terminal: black, monospace, `time.ms │ LEVEL │ tag │ text`, the detail printed under the line. | Two lines of one hitch must read as one (milliseconds); a detail behind a click is a click too many; 10 px lines were unreadable on a 4K screen. | A stacked head / message layout with an expander; a pop-out window. |
| Copy for AI packs the entry, the last five actions, the engine banner, the version and the time as JSON. | One paste gives an assistant everything it needs to diagnose a line. | Copying the text alone. |
| A line with a `nodeId` is a link to its card; selecting text in it does not navigate. | The reader jumps from a symptom to the card; copying must not jump. | A separate "go to" button only. |
| An `ErrorBoundary` wraps the canvas and the tab separately and writes the crash to the Terminal. | A render error must not blank the window with nothing in the log; the bar and the Terminal must survive. | One boundary around the whole shell. |
| `ResizeObserver loop` window errors land as debug. | The browser simply re-lays the frame out; it is not a fault. | Counting it as an error. |
| The engine chip is read-only and opens Settings. | The switch is a money path behind a confirm; a chip toggle had none. | A toggle on the chip. |
| The drawer is open by default; the choice persists per machine. | The Terminal is a first-class debugging surface. | Closed by default. |

### Processes

| Decision | Why | What we rejected |
| --- | --- | --- |
| The tab has no commands of its own; every button dispatches a kernel command. | Cancel and show-node must be the same door for a person and an agent. | Tab-private handlers. |
| The registry is read through one cached snapshot invalidated by `run.*` events and a tick. | `getRuns()` copies; a fresh copy per render would re-render forever. | Subscribing React to the registry directly. |
| The `run.*` subscription is made in `activate` through `ctx.events`. | Deactivating the plugin must unsubscribe — the proof that contributions work. | A module-level subscription. |
| `stalled` is derived at read time; `unresponsive` is a stored flag; neither is a status. | A run's status is a kernel transition; a heartbeat verdict is a witness. | A `stalled` status in the transition table. |
| A finished run keeps no cancel handle. | The recent list showed Cancel buttons that could only fail. | Keeping the controller for symmetry. |
| Show-node switches to the run's canvas first, then the view, then focuses. | A run outlives tab switches; focusing on the wrong canvas misses. | Focusing straight away. |
| The history tail loads once per project (deduped), appends live on `run.finished`, buffers runs that finish mid-load. | Canvas switches inside a project fire `canvas.opened` too; a run finishing during the load would otherwise vanish. | Reloading on every canvas open. |
| `ensureRunVisible` refuses a foreign project's run. | A project's history must never show another project's run. | Any run by id. |
| 2000 finished runs persist per store, 200 load into the panel, 50 rows draw at a time. | Bounded memory and a bounded read; the empty state says exactly this. | A full `getAll`. |
| The cards read kernel instruments only, never a slice store. | Processes is a mirror of the kernel; a slice import would couple it. | Reading the Library or Studio stores. |

### Docs Hub

| Decision | Why | What we rejected |
| --- | --- | --- |
| The handbook, the design notes and the in-repo plugin docs are bundled at build time through `import.meta.glob` with `?raw`. | The docs ship frozen inside the app and never touch the network or the dev server's file rules. | A runtime fetch; a docs folder next to the exe. |
| The architecture guide stays out of the bundle. | It would double the bundle for developer-only content. | Bundling everything under `docs/`. |
| A disabled, declined or un-reconsented plugin's docs are not indexed (`docsEligible`). | A plugin you said no to shows no content anywhere. | Indexing every installed folder. |
| The installed-docs reader is injected. | The plugin may not import the installed-plugins wiring; tests leave it unconfigured. | A direct import. |
| The index rebuilds on every `plugin.*` event, with a generation token. | Installs, consents, toggles and reloads change the page list; a burst must not finish out of order. | A manual reindex only. |
| `marked` only lexes; the token tree becomes React elements; raw HTML renders as text. | Safe by construction with no sanitizer to trust. | `dangerouslySetInnerHTML` plus a sanitizer. |
| External links copy to the clipboard. | No opener permission exists and none is widened for a hyperlink. | Adding the opener plugin. |
| Images render as their alt text. | The docs are prose; a real asset story is out of scope. | Bundling images. |
| The frontmatter reader is hand-rolled. | The format is plain one-line `key: value`; a YAML dependency is not worth it. | A YAML library. |
| Search scores title 5, description 3, heading 2, name 2, body 1, and remembers the heading as the scroll target. | Titles and descriptions say what a page is for; a heading hit lands the reader on the spot. | Plain substring over bodies. |
| The tab id is `docs-hub`, not `docs`. | `docs` is the Documents tab. | Sharing the id. |
| `docsHub.indexed` carries counts and titles only. | Markdown bodies in an event would flood the log bridge. | Full entries in the payload. |
| Plugin docs use the Agent-Skills frontmatter (`name`, third-person `description`). | One file serves the Docs Hub and Claude Code. | A hub-specific format. |
| `sync-skills` touches only folders whose `SKILL.md` carries the full marker prefix; the pre-commit hook writes, `npm run check` verifies with `--check`. | Hand-written skills must be untouchable by tooling; a bare-word marker once matched prose and deleted a hand-written skill. | Deleting any `bcv-plugin-*` folder blindly; build-time-only mirroring. |

### Debug HUD

| Decision | Why | What we rejected |
| --- | --- | --- |
| The sampler runs only while the HUD is on. | A debug tool must cost nothing when it is off. | Always-on sampling. |
| The stores, the hub and the autosave call `perf.count()`; heavy phases call `perf.span()`. | "Laggy" needs numbers before a fix, and a number without a name does not say what to fix. | React's Profiler (a no-op in production); a DevTools trace (the owner does not open DevTools). |
| The `busy` cell is the worst lateness of a 100 ms heartbeat. | It tells a JavaScript-bound lag (busy high) from a GPU-bound one (busy low, fps low). | Guessing from fps alone. |
| The HUD is a game overlay: fixed top-left, 14 px mono, values coloured by threshold, never a coloured background. | A red value on a red background in 10 px type was unreadable on a 4K screen. | A strip in the shell bar. |
| The "slowest 10 s" row lists named spans, worst per name with a count. | A hitch gets a name; forty identical moves fold into one row. | A flat list of every span. |
| Spans under 4 ms are dropped; at most 400 are kept. | Cheap by construction. | Unbounded spans. |
| The key is F8, handled before the text-field gate on every tab. | With `zoomHotkeysEnabled` on, the WebView keeps the browser's accelerator chords, so a Ctrl chord never reaches the page; F8 is no accelerator; a debug overlay is chrome, not editing. | Ctrl+Shift+D (Edge's "add all tabs to favourites"); turning `zoomHotkeysEnabled` off (kills the touchpad pinch). |
| `debug.perf` answers the snapshot to agents. | An agent must read the same numbers a person sees. | A UI-only overlay. |
| The maths is pure and tested; the DOM parts are guarded. | The module must import in Node (vitest) and in headless code. | A browser-only module. |

### Shell, toasts, splash

| Decision | Why | What we rejected |
| --- | --- | --- |
| The shell bar is core chrome at the bottom of every tab and the gate; its Terminal button is disabled with an explanation when the plugin is off. | The door must always exist and must be honest. | A bar owned by the Terminal plugin. |
| A toast carries at most one action button and lives longer when it has one. | One clear next step; the button must be reachable. | Two buttons; a persistent toast. |
| `index.html` paints the splash with the theme's colours written out by hand; React's splash uses the same class names. | The window must never be white; the handoff must be invisible. | A white window until React mounts. |
| Every boot step is contained: an error line, a toast, defaults, and the chain continues. | A blocked store or a failing plugin must never leave the app on the splash. | Failing loud and stopping boot. |
| The boot bar is determinate and names the step. | The reader sees what the app is doing and where it stops. | An endless sweep. |

## Rules that must hold

- Every user-initiated change on these surfaces is a command with a zod schema (I12, I18): `settings.set`, `theme.set`, `plugins.*`, `terminal.*`, `docsHub.*`, `debug.*`, `run.cancel`, `worker.kill`. A form never writes a store.
- A secret value never appears in an event, a log line, a snapshot, `settings.get`, `settings.describe`, `terminal.read` or Copy for AI (C30, C23). `settings.changed` carries the key only. `secrets.set`'s parameter is named `secret`.
- A dangerous value is set only from the Settings tab (`source: "ui"`) with its typed word; agents and plugins get `REJECTED` (C15).
- The gateway token rides only the `get_agent_info` invoke result; `token` is a poisoned hub-event key.
- The log service is always on; disabling the Terminal plugin removes the drawer only. The service subscribes to `command.failed` only; the bridge subscribes to `*` and the action log. Nothing else adds ad-hoc logging for what the bridge already covers.
- The ring evicts the oldest non-error first; audit data lives in the action log and the run history, never only in the Terminal (C17). `terminal.clear` never touches the action log.
- A new tag gets a row in `TOPIC_OF_TAG`; a new narrated event gets a case in `narrateEvent` (unknown events already land as debug lines).
- Every log line, run and error is attributable (I13): the SDK stamps `pluginId`; the bridge stamps `commandId`.
- Installed plugins live under `<appData>/plugins/<id>/` behind per-version consent; no plugin code runs before consent; the `plugins.*` management commands are UI-only (`plugins.list` excepted).
- Only the Settings plugin is essential; every other core plugin may be switched off and must degrade to placeholders.
- The Docs Hub renders from `marked` tokens, never `innerHTML`; a disabled or unconsented plugin's docs are not indexed; plugin docs are `docs/index.md` in Agent-Skills format; `scripts/sync-skills.mjs` mirrors them and `npm run check` fails on drift (I14).
- Kernel code (`src/kernel/docs/docsIndex.ts`, `src/kernel/services/settings.ts`, `secrets.ts`) touches no DOM and no Tauri; adapters are injected (I1, I4).
- The HUD samples only while shown; a new heavy phase is named with `perf.span`, never `console.time`; F8 is handled before the text-field gate and never bound to a browser accelerator chord.
- Processes reads kernel instruments only (`runRegistry`, `mediaService.stats()`, the action log, the workers store); `stalled` and `unresponsive` are never statuses.
- The static splash in `index.html` and `BootSplash.tsx` keep the same class names; a change to `--bg`, `--panel`, `--border-2`, `--text` or `--text-dim` is a change to the hand-written splash colours too.
- Boot registrations are idempotent (C2): the sections registered at module evaluation check `listSettingsSections()` first; the bridge is installed once.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/plugins/settings/manifest.ts](../../src/plugins/settings/manifest.ts) | The Settings plugin manifest: the tab, its sections, its three commands, its docs. |
| [src/plugins/settings/index.ts](../../src/plugins/settings/index.ts) | Activation: the icon-only tab, the Plugins / Agent / Theme / Danger zone sections, the consent overlay, the commands. |
| [src/plugins/settings/SettingsView.tsx](../../src/plugins/settings/SettingsView.tsx) | The tab: sections from the registry, the sticky list with the scroll spy, the bounded column. |
| [src/plugins/settings/SettingsForm.tsx](../../src/plugins/settings/SettingsForm.tsx) | The generated form: draft fields, checkboxes, selects, masked secrets, the dangerous confirm box. |
| [src/plugins/settings/PluginsCard.tsx](../../src/plugins/settings/PluginsCard.tsx) | Every plugin's status, switches, install / reload / uninstall, and its form. |
| [src/plugins/settings/ConsentOverlay.tsx](../../src/plugins/settings/ConsentOverlay.tsx) | The per-version consent screen (`reviewPlugin`). |
| [src/plugins/settings/AgentSection.tsx](../../src/plugins/settings/AgentSection.tsx) | The gateway status, the token, the `claude mcp add` snippet, the Rust health probe. |
| [src/plugins/settings/ThemePicker.tsx](../../src/plugins/settings/ThemePicker.tsx) | The theme select dispatching `theme.set`. |
| [src/plugins/settings/DangerZone.tsx](../../src/plugins/settings/DangerZone.tsx) | The two-dialog factory reset and the separate secrets reset. |
| [src/plugins/settings/commands.ts](../../src/plugins/settings/commands.ts) | `settings.factoryReset`, `settings.clearSecrets`, `settings.listPlugins`; `RESET_WORD`, `FORGET_WORD`. |
| [src/plugins/settings/docs/index.md](../../src/plugins/settings/docs/index.md) | The plugin's Docs Hub page. |
| [src/plugins/corePluginSwitch.ts](../../src/plugins/corePluginSwitch.ts) | Switching core plugins off: `ESSENTIAL_CORE_PLUGINS`, `kernel.disabledCorePlugins`. |
| [src/kernel/registry/settingsSections.ts](../../src/kernel/registry/settingsSections.ts) | `registerSettingsSection`, `listSettingsSections`, `subscribeSettingsSections`. |
| [src/kernel/services/settings.ts](../../src/kernel/services/settings.ts) | The settings service: specs, values, the secret cache, `get` / `has` / `set` / `require` / `describe`, `clearAll`, `withSecretsPreserved`. |
| [src/kernel/services/secrets.ts](../../src/kernel/services/secrets.ts) | `SecretStore`; the memory, IndexedDB and Tauri keychain adapters. |
| [src/kernel/services/settingsIdb.ts](../../src/kernel/services/settingsIdb.ts) | The IndexedDB persistence and the fallback secret store. |
| [src/state/settingsWiring.ts](../../src/state/settingsWiring.ts) | The app's adapters, the `kernel` and `docs` declarations, `loadSettingsAndApply`. |
| [src/commands/defs/settings.ts](../../src/commands/defs/settings.ts) | `settings.describe / get / set`, `secrets.set / clear / has`. |
| [src/commands/defs/plugins.ts](../../src/commands/defs/plugins.ts) | `plugins.list / consent / enable / disable / install / uninstall / reload`. |
| [src/commands/defs/theme.ts](../../src/commands/defs/theme.ts) | `theme.list`, `theme.set`. |
| [src/plugins/google-flow-nodes/settings.ts](../../src/plugins/google-flow-nodes/settings.ts) | The provider's specs, the dangerous `testMode` with `SPEND`, the legacy carry-over. |
| [src/shell/uiScale.ts](../../src/shell/uiScale.ts) | `scaleOf`, `applyUiScale` (WebView zoom / CSS zoom), `armUiScale`. |
| [src/shell/InterfaceSettings.tsx](../../src/shell/InterfaceSettings.tsx) | The Interface section. |
| [src/canvas/navSettings.tsx](../../src/canvas/navSettings.tsx) | The Canvas navigation section. |
| [src/canvas/dockSettings.tsx](../../src/canvas/dockSettings.tsx) | The Dock items section. |
| [src/shortcuts/settingsSection.tsx](../../src/shortcuts/settingsSection.tsx) | The Shortcuts section. |
| [src/docs/settingsSections.tsx](../../src/docs/settingsSections.tsx) | The Documents extra-word sections. |
| [src/plugins/library/settingsSection.tsx](../../src/plugins/library/settingsSection.tsx) | The Library hygiene section. |
| [src/plugins/terminal/log.ts](../../src/plugins/terminal/log.ts) | The log as a data service: `termLog` / `createTermLog` (two lanes, counters, channels, one notification per frame), `topicOf`, `TOPIC_OF_TAG`, `TermEntry`. |
| [src/plugins/terminal/store.ts](../../src/plugins/terminal/store.ts) | The public API: `log`, `term`, `useTerminal` (UI state only), `useTermCounts` / `useUnseenErrors` / `useTermVersion` / `useTermChannels`, `MAX`, `visibleEntries`, `formatEntry`, `SOFT_CODES`. |
| [src/plugins/terminal/termWindow.ts](../../src/plugins/terminal/termWindow.ts) | The drawer's windowing arithmetic: `rowLines`, `layoutRows`, `windowAt`, `detailLines`. |
| [src/plugins/terminal/TerminalPanel.tsx](../../src/plugins/terminal/TerminalPanel.tsx) | The drawer: filters, the terminal-style body, Copy / Copy for AI / crosshair, `copyText`. |
| [src/plugins/terminal/ActionsPanel.tsx](../../src/plugins/terminal/ActionsPanel.tsx) | The action log view with Undo and Save recipe. |
| [src/plugins/terminal/commands.ts](../../src/plugins/terminal/commands.ts) | `terminal.toggle / clear / setChannel / setLevel / setTopic / setQuery / resetFilters / read`. |
| [src/plugins/terminal/manifest.ts](../../src/plugins/terminal/manifest.ts), [index.ts](../../src/plugins/terminal/index.ts) | The manifest and the activation (the `shell-bottom` panel). |
| [src/plugins/terminal/docs/index.md](../../src/plugins/terminal/docs/index.md) | The plugin's Docs Hub page, with debugging recipes. |
| [src/state/logBridge.ts](../../src/state/logBridge.ts) | `installLogBridge`, `SKIPPED_EVENTS`, `narrateEvent`, `narrateAction`, `bounded`. |
| [src/shell/ShellBar.tsx](../../src/shell/ShellBar.tsx) | The bottom bar. |
| [src/shell/ErrorBoundary.tsx](../../src/shell/ErrorBoundary.tsx) | The per-surface crash card that logs to the Terminal. |
| [src/plugins/gen-kit/EngineChip.tsx](../../src/plugins/gen-kit/EngineChip.tsx) | The read-only engine chip. |
| [src/kernel/commands/actionLog.ts](../../src/kernel/commands/actionLog.ts) | The action log the Actions panel and the bridge read. |
| [src/plugins/processes/ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx) | The tab: cards, active / recent runs, workers, history, last actions. |
| [src/plugins/processes/historyTail.ts](../../src/plugins/processes/historyTail.ts) | The per-project history tail store. |
| [src/plugins/processes/index.ts](../../src/plugins/processes/index.ts), [manifest.ts](../../src/plugins/processes/manifest.ts) | Activation (the `run.*` and `canvas.opened` subscriptions) and the manifest. |
| [src/plugins/processes/docs/index.md](../../src/plugins/processes/docs/index.md) | The plugin's Docs Hub page. |
| [src/kernel/runs/runRegistry.ts](../../src/kernel/runs/runRegistry.ts) | The run registry Processes reads. |
| [src/kernel/services/history.ts](../../src/kernel/services/history.ts) | The durable history service (`HISTORY_CAP` = 2000 in `historyIdb.ts`). |
| [src/worker/workersStore.ts](../../src/worker/workersStore.ts) | The worker rows the Workers section shows. |
| [src/plugins/docs-hub/index.ts](../../src/plugins/docs-hub/index.ts) | Activation, `reindex`, `docsHub.search / open / reindex`. |
| [src/plugins/docs-hub/sources.ts](../../src/plugins/docs-hub/sources.ts) | The build-time globs and the injected installed-docs reader. |
| [src/plugins/docs-hub/store.ts](../../src/plugins/docs-hub/store.ts) | The hub's pub/sub store. |
| [src/plugins/docs-hub/render.tsx](../../src/plugins/docs-hub/render.tsx) | `markdownToTree`, `MarkdownView` — tokens to React, no `innerHTML`. |
| [src/plugins/docs-hub/DocsHubView.tsx](../../src/plugins/docs-hub/DocsHubView.tsx) | The tab: sidebar, search, the page, link handling. |
| [src/plugins/docs-hub/manifest.ts](../../src/plugins/docs-hub/manifest.ts), [docs/index.md](../../src/plugins/docs-hub/docs/index.md) | The manifest and the plugin's own page. |
| [src/kernel/docs/docsIndex.ts](../../src/kernel/docs/docsIndex.ts) | `parseFrontmatter`, `slugify`, `extractHeadings`, `buildIndex`, `searchDocs`, `resolveDocLink`. |
| [src/kernel/plugins/installed.ts](../../src/kernel/plugins/installed.ts) | Installed-plugin discovery, `docsEligible`. |
| [src/plugins/installedWiring.ts](../../src/plugins/installedWiring.ts) | Configures the installed-docs reader. |
| [scripts/sync-skills.mjs](../../scripts/sync-skills.mjs) | The docs-as-skills mirror and its `--check` gate. |
| [src/debug/perf.ts](../../src/debug/perf.ts) | `PerfSampler`, `foldFrames`, `foldSpans`, the `perf` singleton. |
| [src/debug/DebugHud.tsx](../../src/debug/DebugHud.tsx) | The overlay, `tone`, `FrameGraph`. |
| [src/commands/defs/debug.ts](../../src/commands/defs/debug.ts) | `debug.toggleHud`, `debug.perf`. |
| [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts), [useShortcuts.ts](../../src/shortcuts/useShortcuts.ts) | The F8 binding and its early handling. |
| [src/canvas/LodContext.tsx](../../src/canvas/LodContext.tsx), [src/plugins/studio/index.ts](../../src/plugins/studio/index.ts), [src/state/controller.ts](../../src/state/controller.ts) | Named spans: LOD flips, `studio.refreshPool`, `canvas.loadDoc` / `canvas.open (wall)`; `perf.count("saves")`; `armUiScale()`. |
| [src/canvas/Toasts.tsx](../../src/canvas/Toasts.tsx), [src/state/appStore.ts](../../src/state/appStore.ts) | The toast component and `toast(text, action?)` / `ToastAction`. |
| [index.html](../../index.html), [src/BootSplash.tsx](../../src/BootSplash.tsx) | The static splash and the live one (`BOOT_STEPS`, `bootLabel`). |
| [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | The boot chain; mounts the bridge, the shell bar, the boundaries, toasts, the HUD. |
| [src/styles.css](../../src/styles.css) | `--term-bg`, `--hud-ok`, `--hud-warn`, the `.term-*`, `.hud*`, `.shell-*`, `.boot*` rules. |
| [docs/handbook/settings.md](../../docs/handbook/settings.md), [theming.md](../../docs/handbook/theming.md), [agent-gateway.md](../../docs/handbook/agent-gateway.md), [runs-and-processes.md](../../docs/handbook/runs-and-processes.md), [installing-plugins.md](../../docs/handbook/installing-plugins.md), [plugin-author-quickstart.md](../../docs/handbook/plugin-author-quickstart.md) | The handbook pages the Docs Hub bundles for these areas. |
| [tests/settingsService.test.ts](../../tests/settingsService.test.ts), [pluginSettings.test.ts](../../tests/pluginSettings.test.ts), [secretsTauri.test.ts](../../tests/secretsTauri.test.ts), [flowSettings.test.ts](../../tests/flowSettings.test.ts), [corePluginSwitch.test.ts](../../tests/corePluginSwitch.test.ts) | Settings, secrets, the dangerous word, the core switch. |
| [tests/terminalEvents.test.ts](../../tests/terminalEvents.test.ts), [pluginTerminal.test.ts](../../tests/pluginTerminal.test.ts), [logBridge.test.ts](../../tests/logBridge.test.ts) | The service, the drawer plugin, the bridge's narration and eviction. |
| [tests/docsIndex.test.ts](../../tests/docsIndex.test.ts), [docsHubPlugin.test.ts](../../tests/docsHubPlugin.test.ts) | The pure index and the hub plugin. |
| [tests/debugPerf.test.ts](../../tests/debugPerf.test.ts) | `foldFrames`, `foldSpans`, the sampler. |
| [tests/history.test.ts](../../tests/history.test.ts) | The durable history the Processes tail reads. |

## Things that trip people up

- Adding a `term.info` for something the bridge already narrates (a command, an event, a run transition). The line appears twice. Check `narrateEvent` and `narrateAction` first; add a case there if the wording is wrong.
- Writing a Terminal line with a new tag and wondering why it lands under `app`. Add the tag to `TOPIC_OF_TAG`.
- Expecting `terminal.clear` to empty the Actions chip. It never does; the action log is kernel audit data.
- Reading a secret with `ctx.settings.get`. It answers `undefined` by design; use `require` in the executor that needs it, and let `CONFIG_MISSING` reach the user.
- Naming a secret parameter `value` on a new command. The action log masks by name; call it `secret`.
- Dispatching `settings.set` for a dangerous value from a plugin or a test with the right word and getting `REJECTED`. Only `source: "ui"` may do it; that is the point.
- Registering a settings section twice in dev (StrictMode runs effects twice). Register at module evaluation guarded by `listSettingsSections().some(...)`, or through `ctx.settingsSections.add` in `activate` (the host tracks and disposes it).
- Drawing a title inside a section component. The tab already draws the registry title; the section shows two.
- Looking for the `kernel` settings form on the Plugins card. There is none; `theme`, `uiScale`, `dockItems`, `canvasInput`, `smoothZoom` and `zoomSpeed` have their own sections, `workerHash` and `disabledCorePlugins` are set through `settings.set` and the plugin switches.
- Running the Settings health check from the page. A webview fetch to `127.0.0.1` always looks failed (CORS); the probe is `agent_selftest` in Rust.
- Binding the HUD (or anything) to a Ctrl chord that a browser uses. With `zoomHotkeysEnabled` on, WebView2 keeps its accelerators and the page never sees the key. F8 works; Ctrl+Shift+D does not.
- Wrapping a heavy phase in `console.time`. Nobody sees it. Use `perf.span(label, ms)` and read the HUD's slowest row.
- Reading a low fps as "JavaScript is slow". Check `busy` first: low busy with low fps is the GPU or the compositor.
- Expecting the sampler to have numbers while the HUD is hidden. `debug.perf` answers zeros until the HUD has been on for a second.
- Putting the architecture guide, or a screenshot folder, under a glob the Docs Hub bundles. `docs/design/*.md` is top level only; `docs/architecture` is not bundled on purpose.
- Rendering docs with `innerHTML` "just for this page". The hub's safety rests on tokens-to-React; a raw HTML token is text.
- Editing `.claude/skills/bcv-plugin-<id>/SKILL.md` by hand. The next commit overwrites it; edit `src/plugins/<id>/docs/index.md`.
- Adding a card to Processes that reads a slice store. Read `runRegistry`, `mediaService.stats()`, the action log or the workers store.
- Changing a splash colour token in `styles.css` and forgetting the hand-written colours in `index.html`. The static and the live splash must look identical.
- Giving a toast two buttons. The shape carries one `ToastAction`.

## Terms for the glossary

- **Settings section** — a card on the Settings tab registered through `registerSettingsSection` / `ctx.settingsSections.add`; the tab renders them by order.
- **SettingSpec** — one declared setting (`key`, `type`, `label`, `description`, `default`, `options`, `dangerous`); the manifest's list drives the form, the storage and the accessors.
- **Secret store** — the `SecretStore` adapter holding secrets: the OS keychain in the desktop app, an unencrypted, warned fallback elsewhere.
- **Dangerous setting** — a setting whose one value needs a typed confirm word and a human at the Settings tab; test mode off needs `SPEND`.
- **CONFIG_MISSING** — the error `require` throws when a setting is unset; its detail names the Settings path and the key.
- **Factory reset** — `settings.factoryReset { confirm: "RESET" }`: every preference, the action log, the run history, the settings and every registered database; secrets kept.
- **Log service** — the always-on Terminal store (`log`, `term`, the ring).
- **Log bridge** — the one module that narrates the action log, every hub event and window errors into the Terminal.
- **Topic** — a Terminal line's area of the app, derived from its tag by `topicOf`.
- **Channel** — the plugin that wrote a Terminal line, or `core`.
- **Ring** — the Terminal's 2500-line buffer that evicts the oldest non-error first.
- **Soft code** — an error code meaning "the caller got it wrong" (`BAD_PARAMS`, `NOT_FOUND`, …); it warns rather than errors.
- **Copy for AI** — the button on a warning or error line that copies the entry, the last five actions, the engine banner and the version as JSON.
- **Shell bar** — the bottom strip on every tab: the Terminal door, error / warning counts, the last line, pending work, the engine chip, the version.
- **Engine chip** — the read-only badge saying whether pixels come from the provider or the placeholder.
- **Error boundary** — the per-surface React catch that logs a render crash to the Terminal and offers "Reload this surface".
- **History tail** — the open project's persisted finished runs, loaded 200 at a time into Processes (2000 survive restarts).
- **Stalled / unresponsive** — a running run with no heartbeat for two minutes (derived) / the worker supervisor's verdict (a stored flag); neither is a status.
- **Docs index** — the parsed pages (`DocEntry`: frontmatter, title, headings with slugs, body) the Docs Hub searches.
- **Frontmatter** — the `---` block with `name` and `description` at the top of a docs page (the Agent-Skills format).
- **Docs-as-skills** — the mirror of plugin docs into `.claude/skills/bcv-plugin-<id>/` kept by `scripts/sync-skills.mjs`.
- **Debug HUD** — the F8 performance overlay: frame stats, counters, the frame graph, the slowest named spans.
- **Span** — a named duration recorded with `perf.span(label, ms)`; the HUD lists the worst per name over ten seconds.
- **Busy** — the worst heartbeat lateness in the last second; high means JavaScript holds the main thread, low with a low fps means the GPU does.
- **Long task** — a main-thread block over 50 ms reported by the browser.
- **Interface scale** — `kernel.uiScale`, the WebView zoom (or CSS zoom) that draws the whole interface larger.
- **Toast** — a transient message with at most one action button.
- **Boot splash** — the loading screen `index.html` paints first and `BootSplash` continues with the named boot steps.
