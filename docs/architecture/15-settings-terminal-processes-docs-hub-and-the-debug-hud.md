# 15. Settings, the Terminal, Processes, the Docs Hub and the debug HUD

## Purpose

This chapter covers the parts of B-Roll Canvas that let a person (or an agent) *configure*, *watch* and *understand* the app rather than make videos with it: the Settings tab, the Terminal drawer, the Processes tab, the canvas status bar's run chip, the Docs Hub tab, the debug HUD, the shell bar, toasts and the boot splash.

The goals are simple to state.

- **Every knob is declared once and reachable by a command.** The same door serves a human clicking a form and an agent calling the command bus.
- **Everything the app does is readable in one place.** A bug can be diagnosed without opening the browser's developer tools (the owner never opens them).
- **Watching costs nothing.** Reading the log, the run list or the frame rate must never be the thing that makes the app slow. A burst of 500 log lines costs the drawer one render; an idle app holds no timer; the HUD's sampler runs only while it is shown.
- **Nothing money-related or secret leaks.** No secret ever lands in an event, a log line or a snapshot.
- **A lag has a number and a name, not a feeling.**

We achieve this with five plugins and a handful of core shell modules.

- **Settings** is a plugin that renders *sections* other code registers. A plugin's own settings come from its manifest, and one declaration drives the form, the storage, the read-time accessor and the error message.
- **The Terminal** is an always-on log *data service* (`termLog`: two circular lanes, counters kept at every push, at most one notification per animation frame) plus a plugin that contributes the bottom drawer. The drawer draws only the rows on screen, with row heights it *counts* from the text instead of asking the browser. A single *log bridge* turns every command, event and window error into a line, so nobody has to remember to log.
- **Processes** reads the kernel's run registry and the durable run history, and draws each run's status through the one status presentation every surface shares.
- **The Docs Hub** bundles the handbook at build time and indexes each enabled plugin's docs, rendering markdown from tokens (never `innerHTML`).
- **The debug HUD** samples frames, a declared list of counters and named spans, and draws them as a game overlay on F8. The same counters are readable by the perf bench through `window.__bcvPerf`.

The shell bar at the bottom is the Terminal's door on every tab; toasts carry at most one action button; the boot splash is painted by `index.html` before any JavaScript runs and handed over to React without a visible seam.

## Words you need

| Term | Meaning |
| --- | --- |
| Settings section | A card on the Settings tab. Any code registers one with `registerSettingsSection({ id, title, order, component })`; a plugin uses `ctx.settingsSections.add`. |
| SettingSpec | One declared setting: `{ key, type, label, description, required?, default?, options?, dangerous? }`. `type` is `string`, `number`, `boolean`, `enum` or `secret`. |
| Secret | A value that must never be shown or logged (an API key). It lives in the OS keychain inside the desktop app, or in a visibly unencrypted fallback elsewhere. |
| Dangerous setting | A setting whose one particular value needs a typed confirm word (`dangerous: { when, confirmWord, warning }`). Money paths use it; the word is `SPEND`. |
| The `kernel` pseudo-plugin | The id under which the app's own settings are declared (`kernel.theme`, `kernel.uiScale`, `kernel.inspectorPlayback`, …). It is not a real plugin. |
| Interface scale | `kernel.uiScale`: how large the whole interface is drawn, in percent. |
| Inspector playback | `kernel.inspectorPlayback`: `play` (selecting a video plays and loops it in the Inspector, the default) or `still` (the poster until a click). |
| Log service | `termLog` in [log.ts](../../src/plugins/terminal/log.ts): the ring of lines, its counters and its one notification per frame. It is always on, even when the Terminal plugin is off. |
| Lane | One of the ring's two circular buffers: `errors` and `others`. A circular buffer adds at one end and drops at the other in O(1) — constant time, whatever its length. |
| Counters | Numbers the log keeps up to date at every push, eviction and clear (lines per level, `errorSeq`, the last line, the channels), so a reader never has to scan the ring. |
| Version | A number the log bumps on every change; `entries()` merges the two lanes once per version and hands the same array back until the next change. |
| Line | One Terminal entry: a time with milliseconds, a level, a tag, a topic, the text, an optional detail (a stack, a payload) and correlation ids. |
| Level | `debug`, `info`, `warn` or `error`. |
| Tag | Who wrote the line (`cmd`, `run`, `flow`, `library`, …). A free string. |
| Topic | Which part of the app a line is about (`api`, `generation`, `commands`, `runs`, `canvas`, …). Derived from the tag by `topicOf`, never chosen by the writer. |
| Channel | The plugin that wrote a line (the SDK stamps `pluginId` on every line a plugin logs), or `core`. |
| Windowing | Drawing only the rows that fit on screen (plus a margin) between two empty spacer boxes, so a 2500-line log costs what one screen costs. |
| Counted row height | A row's height computed from its text (characters ÷ columns × the line height) instead of measured by the browser. |
| Log bridge | `src/state/logBridge.ts`: one module that subscribes to the action log, the event hub and the window, and writes Terminal lines for all of them. |
| Action log | The kernel's record of every dispatched command (name, source, duration, outcome, bounded params). The Terminal's "Actions" chip shows it. |
| Key surface | A region of the app with its own key table, marked by `data-surface="<id>"` on its root (chapter [16](16-shortcuts-tests-and-styling.md)). The Terminal drawer is the surface `terminal.drawer`. |
| Run | A unit of slow work with a kernel-guaranteed lifecycle (queued → running → done / failed / cancelled / interrupted). |
| Status presentation | The one table that turns a status into a label, a tone, a glyph and a cancel flag (`src/canvas/status/presentation.ts`). Every surface that shows a status reads it. |
| Stale ticker | The 15-second timer that marks a silent running run as stalled. It exists only while a run is active. |
| History tail | The persisted finished runs of the open project, loaded 200 at a time into the Processes tab. |
| Docs index | The parsed list of every documentation page (frontmatter, headings with slugs, body) that search runs over. |
| Frontmatter | The `---` block at the top of a markdown page holding `name` and `description` (the Agent-Skills format). |
| Slug | The anchor id of a heading (`## How it works` → `how-it-works`). |
| Docs-as-skills | The mirror of each in-repo plugin's `docs/` into `.claude/skills/bcv-plugin-<id>/`, so one file serves the plugin folder, the Docs Hub and Claude Code. |
| HUD | The debug overlay (head-up display) in the top-left corner. |
| Declared counter | A name in `COUNTERS` (`src/debug/perf.ts`): something the app counts (store updates, autosaves, poster reads, …) that the HUD shows and the bench reads. |
| `window.__bcvPerf` | A frozen, read-only object on the page with the build, the counter list, their running totals and the last snapshot. The perf bench reads it. |
| Span | Something that took time, by name (`perf.span(label, ms)`). The HUD lists the slowest names of the last ten seconds. |
| Busy | The worst lateness of a 100 ms heartbeat timer in the last second — how long JavaScript, layout or paint held the main thread. |
| Long task | A main-thread block over 50 ms, reported by the browser's `PerformanceObserver`. |
| `media q` | The HUD cell showing the app media scheduler's waiting / running jobs right now (`0/0` while idle). |
| Shell bar | The slim strip at the very bottom of the window, on every tab and on the project gate. |
| Toast | A small transient message at the edge of the window. It may carry one action button. |
| Boot splash | The loading screen shown while the app starts. |

## How it works

### The Settings tab

The Settings plugin ([src/plugins/settings/](../../src/plugins/settings/)) contributes one icon-only global tab. `SettingsView` reads the settings-section registry (`listSettingsSections`, sorted by `order` then title) and draws every section in its own card under the title the registry carries — a section component draws no title of its own. A sticky list on the left tracks the section nearest the reading line (a scroll spy) and jumps to a section on click. The content column is bounded so forms never stretch across a 4K window. A section registered by a plugin shows the plugin id next to its title.

```text
Settings tab
┌──────────────┬────────────────────────────────────────────┐
│ Left extra   │ [Left extra words]           (Documents)   │
│ Right extra  │ [Right extra words]                        │
│ Shortcuts    │ [Shortcuts]      grouped by key surface    │
│ Interface    │ [Interface]      scale + Inspector playback│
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
| Left / Right extra words | 10 / 20 | the Documents slice ([settingsSections.tsx](../../src/docs/settingsSections.tsx)) |
| Shortcuts | 30 | [src/shortcuts/settingsSection.tsx](../../src/shortcuts/settingsSection.tsx) — every key grouped by the surface it works on ([chapter 16](16-shortcuts-tests-and-styling.md)) |
| Interface | 34 | [src/shell/InterfaceSettings.tsx](../../src/shell/InterfaceSettings.tsx) — the interface scale and the Inspector's playback |
| Dock items | 35 | [src/canvas/dockSettings.tsx](../../src/canvas/dockSettings.tsx) — Show checkboxes and up / down arrows over `kernel.dockItems` |
| Canvas navigation | 36 | [src/canvas/navSettings.tsx](../../src/canvas/navSettings.tsx) — `kernel.canvasInput`, `kernel.smoothZoom`, `kernel.zoomSpeed`, plus the last gesture the canvas saw |
| Library hygiene | 40 | the Library plugin ([settingsSection.tsx](../../src/plugins/library/settingsSection.tsx)) |
| Generation engine | 45 | the Google Flow provider plugin (the engine switch) |
| Plugins | 50 | the Settings plugin (`PluginsCard`) |
| Agent | 55 | the Settings plugin (`AgentSection`) |
| Theme | 60 | the Settings plugin (`ThemePicker`) |
| Danger zone | 90 | the Settings plugin (`DangerZone`) |

Every control in every section dispatches a command — `settings.set` for a value, `theme.set` for the theme, `plugins.enable` / `plugins.disable` for a switch. The sections own no logic. A second registration of a taken id throws `BAD_MANIFEST`, so a section registered at module evaluation runs once per module load (the Interface section also checks `listSettingsSections()` first), and a plugin's section is tracked by the host and disposed with it.

### Declaring, storing and reading a setting

A plugin declares its settings once in its manifest (`contributes.settings: SettingSpec[]`). The plugin host hands that list to the settings service (`settingsService.registerSettings(id, name, specs)`) the moment the plugin is *registered* — before activation — so the Settings tab can show a form even for a disabled plugin. The app's own settings are declared the same way under the `kernel` pseudo-plugin in [settingsWiring.ts](../../src/state/settingsWiring.ts) (`theme`, `workerHash`, `dockItems`, `canvasInput`, `smoothZoom`, `zoomSpeed`, `uiScale`, `inspectorPlayback`, `disabledCorePlugins`), and the Documents slice declares its one secret under `docs` (`openrouterApiKey`).

The service ([settings.ts](../../src/kernel/services/settings.ts)) keeps three things: the specs, the non-secret values (by storage key `<pluginId>.<key>`) and a cache of secrets it has read. Persistence is injected — IndexedDB in the app (`createIdbSettingsPersistence`), memory in tests — so the kernel never opens a database itself.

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

Changing: `settingsService.set` validates the value against the spec (`checkValue` — a string, a finite number, a boolean, one of the enum options, a non-empty secret), refuses a dangerous value without its word, writes it, then notifies `onChange` listeners and emits `settings.changed { pluginId, key }` — the key only, never the value. Anything that wants to follow a setting subscribes to that event; `armUiScale` in [uiScale.ts](../../src/shell/uiScale.ts) and `useInspectorPlayback` in [inspectorPlayback.ts](../../src/media/inspectorPlayback.ts) are the pattern.

Boot: `loadSettingsAndApply()` is the first boot step, so every value is in memory before anything can run. `settingsService.load()` never rejects: a failing secret read counts as unset and prints a warning.

### The form and the commands

`SettingsForm` renders one plugin's spec list. A boolean is a checkbox, an enum a select, a string or number a draft field that commits on blur or Enter (never per keystroke — each commit is a command and a live re-apply). A secret is a masked field that shows only "set" / "not set" with Set / Replace / Clear; while the secret store is the unencrypted fallback every secret field carries the warning "stored unencrypted — dev mode". A dangerous value opens a confirm box under the field: the warning text, an input for the word, Confirm and Cancel.

The commands ([settings.ts](../../src/commands/defs/settings.ts) and the plugin's [commands.ts](../../src/plugins/settings/commands.ts)):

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

[secrets.ts](../../src/kernel/services/secrets.ts) defines the `SecretStore` interface (`has`, `get`, `set`, `delete`, `keys`, plus a `secure` flag). Two stores exist. Inside the desktop app `createTauriSecretStore(invoke)` calls the Rust `secret_*` commands, which use the OS keychain (Windows Credential Manager) under the service name `bcv/<pluginId>`; it is `secure: true`. Everywhere else `createIdbFallbackSecretStore` keeps plain values in the kernel database and is `secure: false`. `settingsWiring.ts` chooses between them by `isTauri`. A keychain cannot enumerate its keys, so the service clears secrets by walking the registered specs. A secret value leaves the service only through `require` — `get` answers `undefined`, `describe` answers a boolean, and `settings.changed` carries the key. When the fallback store holds any secret, `initApp` writes one `boot` warning line saying secrets are stored unencrypted.

### Dangerous settings and the SPEND word

The Google Flow provider declares `testMode` (default `true`) as `dangerous: { when: false, confirmWord: "SPEND", warning: "…" }`. Turning it off means real credits are spent. Three layers guard it: the form shows the confirm box and sends the typed word; `settingsService.set` refuses the value without the word; and `settings.set` refuses the value unless `cctx.source === "ui"`. The third layer exists because `settings.describe` hands the word to the form — for a program the word is a lookup, not a decision, so only a human at the Settings tab may flip it. The provider's activation carries a stored legacy value over copy-if-absent but never a `testMode = false`: spending never re-arms silently.

### The Plugins card

`PluginsCard` lists every registered plugin (`settings.listPlugins`) with its version, trust (`core` / `trusted`), origin (`bundled` / `appData`) and status (`active`, `failed` with the error code, message, detail and a Copy button, `disabled`, `registered`, `activating`), then its generated `SettingsForm`. A bundled plugin gets a Switch off / Switch on button unless it is essential (`ESSENTIAL_CORE_PLUGINS` holds only `settings`, because switching Settings off would remove the only place to switch anything back on); the choice persists in `kernel.disabledCorePlugins` and is applied at boot before activation, so a switched-off plugin registers but never activates and its nodes render as placeholders. An installed plugin (`plugins.list`) additionally shows a "needs consent" or "declined" badge, Review & enable…, Enable / Disable, Reload (deactivate, re-read the folder, import a fresh bundle) and Uninstall… (an inline panel: a checkbox to forget its secrets and type-the-id; Cancel really cancels; a folder that cannot be deleted toasts the path). A broken installed folder is listed with its problem. The header offers Install plugin… (a folder) and Install .zip… in the desktop app; the browser says it has no file system. Anything declared with specs under an id that is not a plugin (the Documents secret) gets a card marked "app · not a plugin yet". The `kernel` pseudo-plugin gets no generated form: its values are edited by their own sections, or by `settings.set` (`workerHash` has no form at all).

`ConsentOverlay` is mounted once at the shell (`ctx.ui.overlay`). It appears whenever an installed plugin's current version was neither accepted nor declined, or on demand from a Review… button (`reviewPlugin(id)`). It lists the exact contributions the manifest declares (tabs, node types, themes, settings with secrets marked, commands, docs) and states plainly that an installed plugin is arbitrary code. Only the "Not now" button records a decline (per version); clicking the backdrop or pressing Escape merely snoozes the screen for the session, so an accidental click never burns the one-time ask. While it shows it is a blocking key-router modal (`settings.consent`): its Escape snoozes, and no key reaches the app under it.

### The Agent section

`AgentSection` shows the MCP gateway's status, the per-launch bearer token, a ready `claude mcp add --transport http broll-canvas http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"` snippet, Copy buttons and a "Check gateway" probe. The token reaches this panel only through the `get_agent_info` invoke — never an event, a log line or storage. The health probe runs in Rust (`agent_selftest`) because a webview fetch to `127.0.0.1` is cross-origin with no CORS answer and would always look failed. In the browser build the section says the gateway needs the desktop app.

### Settings → Interface: the interface scale and the Inspector's playback

The Interface section holds two radio rows, both committing through `settings.set`.

**The interface scale.** `kernel.uiScale` is an enum (`100`, `125`, `150`, `175`, `200`). `applyUiScale` in [uiScale.ts](../../src/shell/uiScale.ts) clamps the value (`scaleOf`, 50–300), and in the desktop app calls `getCurrentWebview().setZoom(factor)` — the WebView's own zoom, the same thing Ctrl + plus does in a browser, so text, icons, panels, the Terminal and the HUD scale together while the canvas's own zoom stays what it was. In a plain browser (or when the WebView call throws, with a warning line under the `settings` tag) it sets CSS `zoom` on the root element. `armUiScale()` applies the stored value right after the settings load, inside `initApp`, and follows `settings.changed` for `kernel.uiScale`. The zoom guard (Ctrl + wheel) and the key router (Ctrl + = + - _ 0) still keep the page zoom from changing by accident; the setting is the one door ([chapter 16](16-shortcuts-tests-and-styling.md)).

**The Inspector's playback.** `kernel.inspectorPlayback` is `play` (the default) or `still`. [inspectorPlayback.ts](../../src/media/inspectorPlayback.ts) reads it (`readInspectorPlayback`, `useInspectorPlayback`, which re-renders only on `settings.changed` for that key) and turns it into the `autoPlay` the Inspector hands its preview (`inspectorAutoPlay`): `play` returns `undefined`, so each kind keeps its own default — a video plays and loops inside its trim, a sound waits for its play button — and `still` returns `false`, so nothing starts until a click. Either way playback writes no store and renders no React per frame (the Inspector's playhead is a clock, [chapter 09](09-the-media-pipeline.md)), and it pauses while the window is hidden. The setting applies to the canvas Inspector only; the Library pane keeps its own autoplay.

### The theme picker

`ThemePicker` is a select over the theme registry (`listThemes`, built-in and plugin themes alike, the plugin id in brackets). Choosing one dispatches `theme.set { id }`, which applies the token map, remembers it as `kernel.theme` and emits `theme.changed`. The remembered theme is applied at boot right after the settings load, while the splash still covers the shell.

### Factory reset and the secrets reset

The Danger zone asks twice (the first dialog names everything that goes), then dispatches `settings.factoryReset { confirm: "RESET" }`. The handler removes every `bcv:*` preference from `localStorage`, clears the action log, resets the run registry, flushes and stops the history writer (its queued writes would otherwise re-open the kernel database mid-delete), flushes the money ledger and points it at memory until the reload (the same reason), clears every non-secret setting, then deletes every registered database through the one list in [databases.ts](../../src/kernel/services/databases.ts) — connections closed first, a blocked delete reported honestly — and finally the page reloads. Secrets survive on purpose: `withSecretsPreserved` writes the cached secrets back afterwards, because in the browser build the fallback store lives inside the database that was just deleted. Forgetting secrets is its own button and its own command, `settings.clearSecrets { confirm: "FORGET" }`.

#### Life of "the user turns test mode off"

1. On the Generation engine section the user unticks "Test mode (free models)". `Field.set(false)` sees `spec.dangerous.when === false` and no word, so it stores `pending = false` and shows the confirm box with the warning.
2. The user types `SPEND` and clicks Confirm. The form dispatches `settings.set { pluginId: "google-flow-nodes", key: "testMode", value: false, confirm: "SPEND" }` with `source: "ui"`.
3. The command handler checks the spec: it is dangerous, the value is the dangerous one, the source is `ui` — allowed. `settingsService.set` re-checks the word, writes `google-flow-nodes.testMode = false` to the kernel database and emits `settings.changed { pluginId, key }`.
4. The provider's `watchFlowSettings` listener re-applies its runtime config; the log bridge writes `settings │ google-flow-nodes.testMode changed` (no value); the action log records the command with its params.
5. An agent that dispatches the same command with the same word gets `REJECTED`: "can only be set to false from the Settings tab".

### The Terminal: a data service and a drawer

The Terminal is two things.

- The **service** is the log `termLog` ([log.ts](../../src/plugins/terminal/log.ts)), made by `createTermLog` (tests build their own instances with an injected frame scheduler). Its public API is [store.ts](../../src/plugins/terminal/store.ts): the writers `log(tag, text)` and `term.debug | info | warn | error(tag, text, detail?, ctx?)`, `term.withCtx(ctx)` for a whole narrated flow, and the zustand store `useTerminal`, which holds the drawer's **UI state only** — the `open` flag, the filters (`filter`, `channel`, `topic`, `query`) and the badge's acknowledgement `ackErrorSeq`. No line lives in a React store. The service is module-evaluated and always on; disabling the Terminal plugin removes the drawer, never the narration.
- The **plugin** ([src/plugins/terminal/](../../src/plugins/terminal/)) contributes the drawer as a `shell-bottom` panel, registers its key surface `terminal.drawer` and eight commands.

```text
 term.* / log()  ─┐
 command.failed  ─┤   termLog.push(level, tag, text, detail?, ctx?)          O(1)
 the log bridge  ─┘        │
                           ▼
          ┌──────── two circular lanes (2500 lines in all) ───────┐
          │ errors: [e1 e2 …]          others: [d1 i2 w3 d4 …]     │
          └────────────────────────────────────────────────────────┘
                           │ counters kept at push / evict / clear:
                           │ total · per level · errorSeq · last · channels
                           ▼
            version++  ──►  ONE notification per animation frame
                           │                         (500 lines = 1 call)
        ┌──────────────────┼─────────────────────────────┐
        ▼                  ▼                             ▼
   shell bar          Processes tab                  the drawer (only while open)
   useTermCounts      useTermCounts().total          useTermVersion → entries()
   useUnseenErrors    (counters only)                → visibleEntries → layoutRows
   (counters only)                                   → windowAt → memo TermLine rows
```

**Stamping a line.** Every `push` stamps the line: an id, the time with milliseconds (`stamp()`), `ts`, the level, the tag, the topic (`topicOf(tag)` through `TOPIC_OF_TAG`; an unknown tag lands under `app`), the text, the detail and the correlation ids (`pluginId`, `runId`, `nodeId`, `commandId`, `canvasId`). It then emits `terminal.entry { id, level, tag }` — ids only, never the text, so a wildcard listener cannot become a second log.

**The ring: two lanes.** The ring (`TERM_CAPACITY` = 2500, exported as `MAX`) is two circular lanes, `errors` and `others`, each O(1) to push and shift. Below the cap nothing goes. At the cap the oldest non-error goes; only when every line is an error does the oldest error go. The rule "chatter can never push a real error out" is therefore a choice of lane, never a scan or a copy of the ring.

**Counters.** The counts per level, `errorSeq` (every error pushed this session, monotonic — it survives a clear), the last line and the channels (`core` first, then plugin ids in first-seen order) are kept at push, evict and clear. `counts()` and `channels()` keep their object identity until something changes, and `entries()` merges the two lanes by id once per version and hands the same array back until the next push. The red badge on the shell bar is `errorSeq - ackErrorSeq`; opening or closing the drawer and clearing it set `ackErrorSeq` to `errorSeq`, so the badge means "errors logged while the drawer was closed".

**One notification per frame.** Subscribers hear at most one notification per animation frame, however many lines arrived. A hidden page runs no frames, so the scheduler falls back to a 16 ms timer there; a host with no `requestAnimationFrame` (Node, the tests) notifies synchronously; and nothing is scheduled at all while nobody listens. Each notification actually delivered is counted as `termNotifies` (the HUD's counters row).

**The React doors.** `useTermCounts`, `useTermVersion`, `useUnseenErrors` and `useTermChannels` are each a `useSyncExternalStore` over `termLog`. The shell bar and the Processes tab read counters only — never the lines — and only the open drawer reads `entries()`. A plugin that needs lines reads `termLog.entries()` or subscribes with `termLog.subscribe`.

#### Life of a burst of 500 lines

1. A library scan of 500 files finishes; the log bridge narrates each probe, so 500 `term.debug` calls arrive inside one task.
2. Each `push` takes O(1): it lands in the `others` lane, the debug count and `last` move, the version bumps, `terminal.entry` goes out with ids only. The first push asks for one animation frame; the other 499 see a frame already requested.
3. On the next frame `termLog` notifies its listeners once. The shell bar re-reads its counters (one render); the Processes tab's Terminal card re-reads `total` (one render).
4. The drawer, if open, sees one new version: `entries()` merges the lanes once, `visibleEntries` filters once, `layoutRows` counts the new rows' heights, and only the rows inside the visible window render. If the user was pinned to the bottom, the body scrolls to the counted total height.
5. The HUD's `termNotifies` cell reads 1 for that second, not 500.

### The service's own subscription

The service subscribes to one event itself, `command.failed`: a code in `SOFT_CODES` (`BAD_PARAMS`, `NOT_FOUND`, `REJECTED`, `NOT_READY`, `NO_SELECTION`, `BUSY`, …) is "the caller got it wrong" and warns; every other code is an error. Both carry the error's detail and the command's ctx. `BUSY` is the code a second run on a card that is already working gets; it is a warning that says how to cancel or wait, not a crash.

### The log bridge

`installLogBridge()` in [logBridge.ts](../../src/state/logBridge.ts) runs once at module evaluation of the app shell and subscribes to three seams:

```text
 action log ──(successful entries)──► narrateAction ──► debug "cmd" line
                                        name · source · plugin · ms · snapshot · undo:<kind>
                                        detail = the bounded params
 event hub "*" ──(every event)───────► narrateEvent ──► one line per event
                                        except SKIPPED_EVENTS
 window error / unhandledrejection ──► error "app" line with the stack
```

`SKIPPED_EVENTS` holds the events that have their own narrator or fire many times a second: `terminal.entry` (the loop), `command.dispatched` / `completed` / `failed`, `run.progress`, `canvas.changed`, `media.urlMinted`, `work.pendingChanged`, `worker.statusChanged`. `narrateEvent` knows the kernel's events (runs created / moved / finished, canvas opened / saved / edges, node statuses as `nodeId → status (runId, recorded)`, ingest drops and probes, media probe hits and URL swaps, plugin activated / failed / disabled / installed, `settings.changed` as the key only, theme, engine mode, the docs hub, the Studio pool); any other event — a plugin's own — lands as a debug line whose tag is the namespace and whose detail is the payload, bounded to 2000 characters by `bounded`. Every line is `debug` unless it says something went wrong: a failed run warns, a failed plugin errors. Failures of commands are the service's, so they never appear twice. A `ResizeObserver loop` window error is benign (the browser re-lays the frame out) and lands as debug.

The bridge also feeds the HUD: `perf.count("hubEvents")` per event and `perf.span(name, durationMs)` per command.

### The drawer: windowed, with counted row heights

`TerminalPanel` ([TerminalPanel.tsx](../../src/plugins/terminal/TerminalPanel.tsx)) is a resizable drawer (height under the `terminal-h` key in `useApp.inspectorW`, 140 px to 70 % of the window) above the shell bar, on every tab and on the project gate. While it is closed it renders nothing and does not subscribe to the log at all.

Its head shows the line count ("N of M" while a filter narrows), Copy visible (every filtered line with its detail), Doc JSON (`docs.printJson`), Clear (`terminal.clear`) and Close (`terminal.toggle { open: false }`). Its filter row holds the level chips (All / Debug / Info / Warn / Error with the error count), the topic select, the channel select (shown once a second channel has written), the search box (a draft that commits to `terminal.setQuery` after a 220 ms pause) and Reset (`terminal.resetFilters`). The Actions chip swaps the body for the action log.

The body reads like a terminal: black (`--term-bg`), 13 px monospace, one row per entry —

```text
14:02:07.318 │ DEBUG │ cmd        │ canvas.nudgeSelection · keyboard · 2 ms · snapshot · undo:internal
             │      {"dx":10,"dy":0}
14:02:09.004 │ WARN  │ cmd        │ media.screenshot failed: Open the clip in the Inspector or fullscreen first — …
14:02:11.771 │ ERROR │ app        │ Uncaught error: Cannot read properties of null
             │      at FlowCanvas.tsx:412:9
```

— the level padded to five columns (`levelCol`), the tag cut or padded to ten (`tagCol`), a plugin's id before the text, and the detail printed right under the line, indented under the same bar (`detailLines`: the first `DETAIL_MAX_LINES` = 12 lines, each cut at `DETAIL_LINE_MAX_CHARS` = 1000 characters, then a "… N more lines (copy the entry)" line). Nothing needs a click to open. Levels colour the row: a debug line is grey, an info line white with a blue level, a warning amber, an error red.

How it stays cheap ([termWindow.ts](../../src/plugins/terminal/termWindow.ts), pure arithmetic):

```text
 visible lines (filtered, one array per version)
        │  rowLines(e, cols) = lines of headText(e) + detailLines(e), wrapped by CHARACTER at `cols`
        ▼
 layoutRows → prefix offsets  [0, 18, 54, 72, …, totalH]      (TERM_LINE_H = 18 px per line)
        │
        ▼  windowAt(offsets, scrollTop, viewportH, overscan 360 px)
 ┌──────────────── spacer (offsets[start]) ────────────────┐
 │ row start   … memo(TermLine) with its counted height     │  only these mount
 │ row end-1                                                │
 └──────────────── spacer (totalH - offsets[end]) ──────────┘
```

- **Counting, not measuring.** The body is monospace with a fixed line height and wraps character by character (`word-break: break-all`), so a line of n characters in a body `cols` wide takes ⌈n / cols⌉ lines. `headText` counts the exact printed head (the real time string, the plugin chip), not a nominal width (`PREFIX_COLS` = 36 is the documented nominal). The column count comes from a hidden probe row — itself a `.term-line`, in the rows' own font — measured only when the body resizes (a `ResizeObserver`).
- **Only the window renders.** Each row is a memoised `TermLine` with an explicit height; a detail exists only while its row is on screen.
- **The scroll is written, never read.** While the user is pinned to the bottom, a layout effect writes `scrollTop = totalH`; the window is computed from the pinned bottom directly, so new lines never flash an empty region. Nothing reads `scrollHeight`.
- **A scrolled-up view stays put.** When older lines leave the full ring, the top visible line keeps its place: `anchorAt` remembers it by entry id and `anchoredScrollTop` restores it. The body's own `overflow-anchor` is off because the spacers would fight the browser's native anchoring.

On hover, three buttons appear at the row's right edge: the crosshair (a line that carries a `nodeId` is a link — click centres that card on the canvas through `pendingFocus` and `view.set`), Copy for AI on warnings and errors (the entry, the last five actions, the engine banner, the app version and the time as JSON), and Copy (message + detail via `formatEntry`, which appends the correlation ids). `copyText` falls back to a hidden textarea when the clipboard API refuses.

`visibleEntries` is a pure function of the state: level AND channel AND topic AND search (`entryMatches` looks at the text, the tag, the topic and the ids — never the detail).

### The drawer as a key surface

The drawer's root carries `data-surface="terminal.drawer"`, and the plugin registers that surface itself in `activate()` through `ctx.surfaces.register` — no keys of its own, extending the tab root (never the canvas). A click in the log makes it the active surface (chapter [16](16-shortcuts-tests-and-styling.md)), so Delete, the arrows or F pressed afterwards never reach the cards, while the tab's own keys and Ctrl+Z (the tab's undo history) still work. The surface leaves with the plugin.

### The filters as commands, and `terminal.read`

Every filter is a command so an agent debugging the app has the same view a person has: `terminal.setLevel { level }`, `terminal.setTopic { topic }`, `terminal.setChannel { channel }`, `terminal.setQuery { query }`, `terminal.resetFilters`, plus `terminal.toggle { open? }` and `terminal.clear` (the action log is separate and never cleared by it). `terminal.read { limit, level?, topic?, query? }` answers the newest matching lines from `termLog.entries()` (at most 500), using the drawer's current filters unless overridden. The log never carries secrets, so neither does the read.

### The Actions panel

`ActionsPanel` lists the last 200 commands newest first — time, source (an agent's action wears the ⚡ badge), name, duration, outcome — with an Undo button on the most recent snapshotted entry of the open canvas (undo is last-in-first-out and the tooltip says so) and a Save recipe… bar that dispatches `recipes.save { name, count }`.

### The engine chip

`EngineChip` ([EngineChip.tsx](../../src/plugins/gen-kit/EngineChip.tsx)) is the one read-only badge saying where pixels come from: the active provider's name or "Placeholder". It re-renders on `engine.modeChanged` and clicking it opens the Settings tab; the switch itself lives in the provider's section behind the credit-spend confirm. The shell bar and the Processes tab mount it.

### The error boundary

`ErrorBoundary` ([ErrorBoundary.tsx](../../src/shell/ErrorBoundary.tsx)) wraps the canvas and the active tab separately. A render crash writes `The <name> crashed while rendering: …` with the stack and the component stack to the Terminal and shows a small card with "Reload this surface". The shell bar and the Terminal stay up, so the crash can be read and copied.

### The shell bar

`ShellBar` ([ShellBar.tsx](../../src/shell/ShellBar.tsx)) is the bottom of `.app-shell` on every tab and the gate: the Terminal toggle (with the unseen-error badge while closed; disabled with an explanation when the Terminal plugin is off — `hasCommand("terminal.toggle")`), the live error and warning counts (a click opens the drawer on that level), the last line the app wrote (a click opens the drawer on all levels), "processing N…" while work is pending (`useApp.queuePending`), the engine chip and the app version. It reads `useTermCounts()` and `useUnseenErrors()` only — O(1) counters, at most one re-render per frame.

#### Life of "a command fails"

1. A video card is selected but no preview is mounted (the Inspector is closed). The user presses Shift+S. The key router's canvas surface finds its `editor.screenshot` binding, sees exactly one selected card and dispatches `media.screenshot { nodeId }` with `source: "keyboard"`. The handler throws `KernelError("NOT_READY", "Open the clip in the Inspector or fullscreen first — the screenshot takes the frame the preview shows.")`.
2. The bus records the failed entry in the action log and emits `command.failed { name, error }` with the ctx.
3. The service's subscription sees `NOT_READY` in `SOFT_CODES` and pushes a `warn` line under the `cmd` tag (topic `commands`), the error's detail as the detail, the ctx attached.
4. The bridge's action-log subscription sees the entry but `narrateAction` returns `null` for a failure — no second line.
5. On the next frame the shell bar's warning chip ticks up (one counter read); if the drawer is closed nothing else changes (only errors bump the badge). The user clicks the chip: `terminal.toggle { open: true }` then `terminal.setLevel { level: "warn" }`.
6. Copy for AI on that line copies the entry, the last five actions, the engine banner and the version as one JSON blob.

### The Processes tab

The plugin keeps the id `processes` but its tab, its name and its Docs Hub page are titled **Activity**; the rest of this chapter says "Processes" for the plugin and its code.

The Processes plugin ([src/plugins/processes/](../../src/plugins/processes/)) contributes one global tab and no commands of its own; every button dispatches a kernel command. `ProcessesView` reads the run registry through one cached snapshot (`useSyncExternalStore` over `snapshot()`, invalidated by `invalidateRuns`, which `activate` subscribes to `run.*` through `ctx.events` — so deactivating the plugin unsubscribes). A tick (`useTick`) refreshes elapsed times and stall detection every second while something is active and every two seconds otherwise (the Media card moves without runs).

```text
┌ Engine ┐ ┌ Generation queue ┐ ┌ Ingest ┐ ┌ Busy counter ┐ ┌ Media ┐ ┌ Terminal ┐
│ chip   │ │ N running        │ │ probes │ │ in flight    │ │ URLs  │ │ lines    │
└────────┘ └──────────────────┘ └────────┘ └──────────────┘ └───────┘ └──────────┘
Active runs      run · kind · [card] · status · waited · elapsed · progress · [Cancel]   [Cancel all]
Recently finished  (the registry's ring, 30 shown)
Workers          worker (kinds) · pid · state · cpu · rss · restarts · uptime · [Kill]
Unfinished paid requests   when · provider · what · price · [Ask the provider] | [I checked — close it]
Ledger           the money ledger's last 8 lines (kind · what · amount)
History          all | done | failed | cancelled | interrupted   (50 rows + Show more)
Last actions     the newest 12 action-log entries
```

The cards read kernel instruments only: `queueStats()` (running / waiting), `ingestStats()` (probes pending; not cancellable), `queuePending` (the busy counter the shell bar shows), `mediaService.stats()` (object URLs, estimated blob bytes, video slots and their peak, probe- and URL-cache hits, foreign URLs, WebGL contexts — must read 1 — the LUT bake and frame times, graded thumbs) and the Terminal's line count (`useTermCounts().total`) and action count.

**A row's status comes from the one presentation.** A `RunRow` shows the label, the kind (the plugin id on hover), a card button (`showNode`: switch to the run's canvas with `workspace.switchCanvas` if needed, then `view.set`, then `pendingFocus`), the status, the waited and elapsed times, the progress note or the error message, and Cancel (`run.cancel { runId }`) while the run is cancellable. The status cell is `runStatusPresentation(run)` from [presentation.ts](../../src/canvas/status/presentation.ts) — the same table the Inspector's pill and the Navigator's dot read through `nodeStatusPresentation` — drawn with `StatusGlyphIcon`. It speaks the run's lane and verb: a queued run in a lane reads "Queued · 1 ahead", a running one its verb ("Transcribing", "Generating"). A flag speaks before the status: `unresponsive` is the worker supervisor's stored verdict and reads "Not responding"; `stalled` is derived at read time (running with no heartbeat for two minutes) and reads "Stalled". Both wear the warning tone and the stall glyph, and neither is a status. Tones map to existing tokens (busy `--info`, ok `--ok`, warn, danger, muted `--text-faint`). The Processes table spins its running ring — it is off the canvas. A history row is a stored run: it shows its terminal status, never a live flag. Cancel all dispatches `run.cancelAll`. At most 50 active and 30 recent rows draw.

`WorkersSection` lists the OS worker processes from [workersStore.ts](../../src/worker/workersStore.ts) (worker id and version, the task kinds it answers, pid, state, CPU, RSS, restarts, uptime) with a Kill button dispatching `worker.kill` — the supervisor restarts the worker fresh. Desktop only; the browser shows the honest empty state.

`SpendSection` ([SpendSection.tsx](../../src/plugins/processes/SpendSection.tsx), fed by [spendFeed.ts](../../src/plugins/processes/spendFeed.ts), a module store) lists the paid requests whose ending the app does not know (`spend.unfinished` — an intent in the money ledger with no outcome, [chapter 4](04-the-kernel.md)) with an **Ask the provider** button dispatching `spend.resolve` as the person (the answer's note is a toast) — or, for a provider the app cannot ask, the words "the app cannot ask this provider" and **I checked — close it** (the same command, recorded `unknown`, nothing sent); a request this session is still running is not listed — and the ledger's last 8 lines (`spend.ledger`). Both are reads, loaded when the section mounts and reloaded on `spend.changed` / `run.finished` at most every 400 ms while it is shown; the subscriptions are `ctx.events` ones and the deactivate stops the timer.

`HistorySection` shows the open project's durable tail. [historyTail.ts](../../src/plugins/processes/historyTail.ts) is a tiny module store: `loadHistoryTail(projectId)` runs on `canvas.opened` (deduped by project — a canvas switch inside a project fires it too) and reads the newest 200 rows through the history service; `appendFinished` keeps it current on `run.finished` without re-reading IndexedDB; runs that finish while the tail is loading are buffered and merged. `run.show { runId }` (a result card's "Show run") opens the tab and highlights the run through `pendingRunReveal`; `ensureRunVisible` fetches a run that sits beyond the loaded tail, but never a foreign project's run. The service keeps 2000 finished runs per store (`HISTORY_CAP`), oldest dropped first; the empty state tells the whole truth (200 load into the panel, 2000 survive restarts).

### The canvas status bar's run chip

The canvas's corner readout ([StatusBar.tsx](../../src/canvas/StatusBar.tsx)) shows the card count, the selection count and — while anything is live — a chip "2 running · 1 queued" (`runChipText`). The numbers come from [runCounts.ts](../../src/canvas/status/runCounts.ts), an external store over the run registry that re-counts only on `run.created`, `run.statusChanged` and `run.finished` — never on `run.progress` (about five a second) and never on a clock — and listens to the hub only while a component is subscribed. Its ring spins only while a run is running; it sits in the canvas chrome, outside React Flow's transformed layer. The shell bar keeps its own "processing N…": the busy counter `queuePending`, which `work.pendingChanged` moves for pending generations and file reads — a different number from the count of runs.

### The stale ticker

"Stalled" is derived, not stored, and the kernel registry holds no timer of its own. [staleTicker.ts](../../src/canvas/status/staleTicker.ts) is the app's timer: armed once in [hostWiring.ts](../../src/plugins/hostWiring.ts), it starts an interval on `run.created`, calls `runRegistry.refreshStale()` every `STALE_TICK_MS` (15 s), and stops the moment the registry has no active run. An idle app therefore holds no timer at all. `refreshStale` notifies only the cards whose flag flipped, so a tick with nothing stalled renders nothing. In Node the interval is `unref()`'d, so a test is never held open.

### The Docs Hub

The Docs Hub plugin ([src/plugins/docs-hub/](../../src/plugins/docs-hub/)) contributes one global tab (`docs-hub` — the id `docs` belongs to the Documents tab), three commands and one index over four source kinds:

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

[sources.ts](../../src/plugins/docs-hub/sources.ts) holds the three build-time globs (`HANDBOOK`, `DESIGN`, `PLUGIN_DOCS`; the patterns must stay static literals) and the injected reader for installed plugins. `configureInstalledDocsReader` is called by [installedWiring.ts](../../src/plugins/installedWiring.ts) so the plugin never imports the installed-plugins wiring; the reader applies `docsEligible` — the manifest declares docs, the folder has no problem, the record is enabled and the consented version equals the current version. `reindex` runs at activation and on every `plugin.*` event; a generation counter drops a reindex that a newer one overtook during the disk read.

The kernel half, [docsIndex.ts](../../src/kernel/docs/docsIndex.ts), is pure and DOM-free: `parseFrontmatter` reads the `---` block as plain `key: value` lines (no YAML dependency), `extractHeadings` scans `#`–`####` outside fenced code and gives duplicate slugs `-2`, `-3`, `slugify` makes GitHub-style anchors, `buildIndex` takes the title from frontmatter, else the first H1, else the file name, `searchDocs` scores a token match (title 5, description 3, a heading 2 — remembered as the scroll target — name 2, body 1; the snippet is the text around the first body match, else the description), and `resolveDocLink` turns a link inside a page into an entry (`#anchor` → same page; `x.md`, `./x.md`, `../y/x.md` → the entry whose path matches relative to the current page; anything with a scheme → `null`).

Rendering is [render.tsx](../../src/plugins/docs-hub/render.tsx): `marked` only *lexes* the markdown into tokens; `markdownToTree` walks that tree into plain `{ tag, props, children }` nodes (pure, tested in Node) and `MarkdownView` turns them into React elements. Raw HTML tokens become visible text, so a document can never inject a script — safe by construction, no sanitizer to trust. Images render as their alt text. Every link goes through `onLink`: an in-hub target opens in place (scrolled to its slug), an external `http(s)` link is copied to the clipboard with a toast (the desktop shell has no browser-opener permission and none is widened for a hyperlink), anything else toasts "No page for … here".

`DocsHubView` draws the sidebar (the search box; while a query is typed, the hits with their group and snippet; otherwise the groups with a book or puzzle icon and the version badge) and the page (the frontmatter description on top, then the body). The store ([store.ts](../../src/plugins/docs-hub/store.ts)) is a hand-rolled pub/sub whose state object is replaced wholesale on every `setDocsHub`.

Commands: `docsHub.search { query, limit? }` (agent-visible: the ids feed `docsHub.open`), `docsHub.open { id, slug? }` (selects the page, sets `pendingSlug`, dispatches `view.set`), `docsHub.reindex {}`.

#### Life of "search the docs"

1. The user types `keychain` in the sidebar box. The view calls `searchDocs(entries, "keychain")` and stores the hits.
2. The handbook's settings page scores 3 (its description mentions the keychain) + 1 (its body does) = 4 and carries no slug, because none of its headings mentions the word; a page whose heading matched would add 2 and remember that heading. The hits list best first, each with its group and a snippet cut around the first body match.
3. The user clicks the first hit. `select(id, slug)` sets `selectedId` and `pendingSlug`; on the next render the body scrolls to the heading when the hit carried a slug, else to the top.
4. An agent does the same with `docsHub.search { query: "keychain" }` and `docsHub.open { id, slug }`.

### Docs as skills

[sync-skills.mjs](../../scripts/sync-skills.mjs) mirrors every in-repo plugin's `docs/` into `.claude/skills/bcv-plugin-<id>/`: `index.md` becomes `SKILL.md` with the `<!-- AUTO-SYNCED from src/plugins/<id>/docs/index.md … -->` marker inserted right after the frontmatter, and `docs/references/*` is copied. Only a folder whose `SKILL.md` carries the full marker prefix is ever overwritten or deleted, so a hand-written skill is untouchable by the tool. The pre-commit hook runs the writer and stages the mirrors; `npm run check` runs `--check`, which writes nothing and fails on a missing, stale or orphaned mirror. One file therefore serves the plugin folder, the Docs Hub and Claude Code — edit the plugin's `docs/`, never the mirror.

### The debug HUD

**The sampler.** [perf.ts](../../src/debug/perf.ts) holds `PerfSampler` and its singleton `perf`. `perf.start()` (idempotent) runs one `requestAnimationFrame` loop that records every frame boundary, a 100 ms heartbeat timer that records its own lateness, a one-second timer that folds everything into a `PerfSnapshot`, and a `PerformanceObserver` for `longtask` entries when the browser has it. `perf.stop()` ends all of it. The maths (`foldFrames`, `foldSpans`) is pure and tested; the DOM parts are guarded so the module imports in Node.

**The declared counters.** Every counter is declared once, in `COUNTERS`, in a pinned order:

| Counter | Counted by |
| --- | --- |
| `storeUpdates` | the canvas store's one `setState` and the Studio timeline store — the Inspector's playhead is a clock and writes no store |
| `hubEvents` | the log bridge, once per hub delivery |
| `saves` | the controller, once per canvas save |
| `indexBuilds` | the graph index ([canvasIndex.ts](../../src/state/canvasIndex.ts)), once per structure rebuild — a drag frame or a selection click builds none |
| `patchFlushes` | the background patch queue ([patchQueue.ts](../../src/state/patchQueue.ts)), once per flush that found work — at most one per frame |
| `contentRevs` | the canvas store, once per `rev` bump — the autosave's signal |
| `posterReads` | the blob store, once per poster or clip record read |
| `rfDimensionChanges` | the canvas store's `onNodesChange`, once per card React Flow re-measured |
| `termNotifies` | `termLog`, once per delivered notification, plus each `useTerminal` UI-state change |
| `mediaQueued` | the app media scheduler ([mediaWiring.ts](../../src/media/mediaWiring.ts)), once per job it creates |
| `gradeDraws` | the grade renderer ([renderer.ts](../../src/media/grade/renderer.ts)), once per NEW video frame it draws (a redraw of the same frame does not count); the grading bench reads it |

`perf.count(name, n?)` adds to the per-second value and to a running total that never resets. The HUD, `debug.perf` and the perf bench all read the same list. The bench must read them on a production bundle without importing any app module, so the module installs `window.__bcvPerf` at load in every build: a frozen object with `build`, `counters` (the list), `totals()` and `snapshot()` — numbers only, nothing that can change the app.

**The spans.** Spans arrive through `perf.span(label, ms)`: the bridge names every command with its duration; the controller names `canvas.loadDoc`, `canvas.open (wall)`, `canvas.serialize` and `canvas.save (idb)`; the canvas store names `canvas.normalize`; the graph index names `canvasIndex.build`; the LOD writer names its flips (`lod class: cards -> colour tiles` and back); the poster repair names `posterRepair.sweep`; the media scheduler names every job of 4 ms or more as `media.<kind>`; the Studio names `studio.refreshPool`; the observer names each `long task`. Nothing under 4 ms is kept, at most 400 spans are, and `foldSpans` answers the worst per name inside the last ten seconds (`SLOW_WINDOW_MS`), worst first, with a count.

**The overlay.** [DebugHud.tsx](../../src/debug/DebugHud.tsx) mounts at the top of the app shell and renders only while `useApp.debugHud` is on; it starts the sampler on show and stops it on hide, so the sampler costs nothing when the HUD is off. It is a game overlay: fixed top-left over everything, 14 px monospace, each value coloured green / amber / red by two thresholds (`tone`) — never a coloured background, so a red number stays readable — and one `setState` a second.

```text
fps 158  frame 6.3ms  worst 9.1ms  slow 0  busy 3.0ms  long 0  ▁▁▁▁▁▂▁▁▁▁▁  build PROD   ×
store/s 0   events/s 2   saves 0   heap 412MB   dom 3120   media 1
indexBuilds 0  patchFlushes 0  contentRevs 0  posterReads 0  rfDimensionChanges 0  termNotifies 1  mediaQueued 0  gradeDraws 0  media q 0/0
nodes 400 · 412e   zoom 60%   ingest 0   peaks 3/12   drag no
slowest 10s   canvas.loadDoc 31ms   canvasIndex.build 12ms   lod class: cards -> colour tiles 6ms
```

- **Row one, the frame:** fps, the average frame time, the worst frame, frames over 33 ms (a visible hitch each), busy, long tasks (count × the longest), `FrameGraph` — a 180 × 30 canvas with one bar per frame of the last second, green under 17 ms, amber under 33, red above, with a line at 16.7 ms (60 fps) — and the **build badge**: `DEV` (amber) or `PROD` (green). React's development build is much slower, so smoothness is judged on PROD only.
- **Row two, the app:** store updates, hub events and autosaves per second, the JS heap (Chromium only), DOM elements, mounted `<video>` / `<audio>` elements (each a decoder).
- **Row three, the declared counters:** every counter of `COUNTERS` the row above does not show, per second, then **`media q`** — the app media scheduler's waiting / running jobs right now (waiting counts queued plus parked jobs), with the per-lane numbers in its tooltip. It reads `0/0` while idle, and then nothing asks for a frame.
- **Row four, the canvas:** cards and edges, the zoom (on the canvas tab), files being probed, waveforms made / waveform records read this session (`peaksStats`), whether a drag / pan / zoom is in flight.
- **Row five:** the slowest-10 s list of named spans.

Reading it: a low fps with a *low* busy means the GPU or the compositor is the bottleneck (big pictures, filters); a low fps with a *high* busy means JavaScript is, and the slowest row says which command or phase. The rule for new code: name a heavy phase with `perf.span`, never a `console.time`; a new counter is a new name in `COUNTERS` (the bench and its gate test read that list).

The key is F8 (`debug.toggleHud`, a rebindable key action on the key router's `chrome` surface: before every other rule, on every tab and the project gate, even inside a text field — a debug overlay is chrome, not editing). `debug.perf` answers the last snapshot as numbers, the slowest spans, every declared counter per second, their running totals and the build, for an agent (the per-second values are zeros until the HUD has been on for a second; `running` says whether the sampler is live; the totals always count).

#### Life of "the canvas stutters"

1. The user pastes a large workflow and the canvas feels heavy for a moment. They press F8. `debug.toggleHud` flips `useApp.debugHud`; `DebugHud` mounts and calls `perf.start()`.
2. One second later the first snapshot arrives: fps 31, busy 48 ms (red), long 1×180 ms, and the slowest row reads `canvas.pasteGraph 180ms`, `canvasIndex.build 38ms ×2`, `long task 180ms`.
3. Busy is high, so JavaScript is the cost; the named spans point at the paste and the index rebuild it caused. The user (or an agent through `debug.perf`) now has a name to look for in the Terminal — `terminal.setQuery { query: "pasteGraph" }` shows every dispatch with its duration.
4. Had busy been low with the same fps, the cause would be GPU-side (a filter, a large picture, a layer) and no span would name it; the counters row then says whether the app itself was busy (`storeUpdates`, `rfDimensionChanges`, `mediaQueued`) or idle.

### Toasts

`useApp.toast(text, action?)` appends a toast (at most four live at once — the newest three plus the new one) and schedules its dismissal: 2.6 s for a plain message, 6 s for one carrying a `ToastAction { label, run }`, so the button is reachable. `Toasts` ([Toasts.tsx](../../src/canvas/Toasts.tsx)) draws them; clicking the button dismisses the toast and runs the action. The duplicate-request hint ("You generated this exact request before — Show it") is the standing example. A toast carries one button, never two.

### The boot splash

[index.html](../../index.html) paints the splash before a single byte of the bundle arrives: a `#splash` element with the `.boot` classes and the Graphite colours written out by hand (an HTML file cannot read CSS variables that do not exist yet), so the window is never white. The moment React mounts, `BrollCanvasApp` removes `#splash` and renders `<BootSplash />` with the same class names, so the handoff is invisible. The boot chain runs seven contained steps — settings, theme, installed plugins, plugins, app, agent bridge, worker bridge (`BOOT_STEPS`) — and each sets `useApp.bootStage`, which turns the bar determinate and names the step. A step that throws writes a `boot` error line and toasts `Boot: <step> failed — see the Terminal`, and the chain moves on with defaults; `ready` lifts the splash either way.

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
| A second section with a taken id throws `BAD_MANIFEST`. | Two cards with one id would fight over the scroll spy and the order; the error names who registered it first. | Silently replacing the first one. |
| The factory reset is a command behind the word `RESET`, dispatched after two dialogs. | An action-log entry and a test can reach it; the word makes an accidental dispatch harmless. | An inline `onClick` that deletes. |
| The reset keeps secrets, in the keychain and in the fallback (written back after the delete). | A reset that forgot API keys would be a trap; the fallback lives in the deleted database. | One confirm for everything. |
| Forgetting secrets is a separate command behind `FORGET`. | The two intentions differ; each gets its own confirm. | A checkbox on the reset dialog. |
| The reset flushes and stops the history writer before deleting databases. | Queued history writes would re-open the kernel database mid-delete and re-persist ghosts. | Deleting first and hoping. |
| Databases are deleted through the one registered list, connections closed first, "blocked" reported. | A hand-typed array misses the stores added later; a blocked delete mistaken for done leaves data behind. | A hard-coded array of names. |
| Core plugins can be switched off from the Plugins card; the choice persists in `kernel.disabledCorePlugins` and applies before activation. | Disabling a provider to see placeholders needs a UI door; a switched-off plugin must still show in Settings. | A code-level set only. |
| The Settings plugin itself is essential and cannot be switched off. | It is the only place to switch anything back on. | Letting every plugin be disabled. |
| Consent is per version; only the "Not now" button records a decline; backdrop and Escape snooze for the session. | A new version may ask for new contributions; an accidental click must not burn the one-time ask. | Consent once per id forever; dismiss-on-click as a decline. |
| The consent screen is a blocking key-router modal. | A plugin under review must not receive a key, and Escape must snooze rather than reach the canvas under it. | A window key listener that let other keys through to the canvas. |
| The consent screen lists the exact declared contributions and says an installed plugin is arbitrary code. | The reader decides with the facts; installed plugins are full-trust. | A vague "allow this plugin?" prompt. |
| Uninstall is one inline panel: the secrets checkbox and type-the-id; Cancel really cancels. | A chain of dialogs loses the reader; a plain Cancel must not delete anything. | Three stacked confirm dialogs. |
| The Agent section shows the token visibly, copyable, with the `claude mcp add` snippet; the token arrives only as an invoke result. | The token exists to be pasted; it must never ride an event, a log or storage. | A masked token field. |
| The gateway health check runs in Rust. | A webview fetch to `127.0.0.1` is cross-origin with no CORS answer and always looks failed. | A `fetch("/health")` from the page. |
| The interface scale is a kernel setting applied as the WebView's own zoom, CSS zoom in a browser. | A 4K screen at 100 % makes 11 px chrome unreadable; the WebView zoom scales everything together while the canvas's zoom stays. | Per-panel font settings; CSS zoom on the root in the desktop app (React Flow's pointer maths under a zoomed root is not to be trusted). |
| `armUiScale` runs right after the settings load, inside `initApp`. | Nothing should be drawn at the wrong size first. | Applying it when the Settings tab opens. |
| The Inspector's playback is a kernel setting (`play` default, `still`) on the Interface section, written through `settings.set`. | "The Inspector is the player" stays the default, yet a person who finds autoplay noisy can turn it off; an agent reads and writes the same value. | A toggle stored in the Inspector's own component state; tying the Library pane to it. |
| `play` hands the preview `autoPlay = undefined`, `still` hands `false`. | `undefined` keeps each kind's own default: a video plays, a sound waits for its button — `true` would make an audio card blast on select. | `autoPlay = (mode === "play")`. |
| The theme picker dispatches `theme.set`; the choice is the `kernel.theme` setting. | One command, one storage, `theme.changed` for everyone. | The picker writing the DOM directly. |
| Every Settings control dispatches a schema'd command (I18). | The same door serves a person and an agent; the action log sees every change. | Direct store writes from a form. |

### The Terminal and the log bridge

| Decision | Why | What we rejected |
| --- | --- | --- |
| The log is a data service (`termLog`) outside React; `useTerminal` holds UI state only (open, filters, `ackErrorSeq`). | Lines in a zustand store would re-render every subscriber for every line, and the drawer would pay O(ring) per push. With the service, a reader subscribes to exactly what it shows. | Keeping `entries` in the zustand store; a second ring for the drawer. |
| The ring is two circular lanes, `errors` and `others`, merged by id once per version. | The eviction rule ("the oldest non-error goes first; errors only when every line is one") becomes a choice of lane — O(1), no scan, no copy of 2500 lines at the cap. | One array with a scan-and-splice eviction per line at the cap; a separate errors list with its own cap. |
| The ring holds 2500 lines and evicts the oldest non-error first. | Chatter can never push a real error out; 2500 lines is a session, not a memory problem. | Per-level caps. |
| Counters are kept at push, evict and clear; `counts()` and `channels()` keep their identity between changes; `entries()` returns one array per version. | The shell bar and Processes read O(1) numbers; `useSyncExternalStore` needs a stable snapshot to avoid render loops. | Recounting the ring on every render. |
| `errorSeq` is monotonic and survives a clear; the badge is `errorSeq - ackErrorSeq`, acknowledged on every open, close and clear. | The badge means "errors logged while the drawer was closed": errors seen while it was open are acknowledged on close. | Acknowledging only on open (it would count errors the user already saw). |
| Subscribers get at most ONE notification per animation frame; a hidden page uses a 16 ms timer; Node notifies synchronously; nothing is scheduled while nobody listens. | A burst of 500 lines costs one render, not 500 (tested: 500 pushes, 1 notification). Idle means idle, and the tests stay synchronous. | Notifying per push; always requesting a frame. |
| `useTerminal` keeps its `push` and `clear` actions, which hand off to `termLog`; `clear` also acknowledges the badge. | Callers keep one door; a clear that forgot to acknowledge would leave a badge counting errors the log has dropped. | Making every caller call `termLog.clear()` and acknowledge separately. |
| `termNotifies` counts delivered notifications and UI-state changes. | The bench's idle probe with the Terminal open must read 0 per second; a non-zero value names a chatty writer. | Not counting the Terminal. |
| Only the open drawer reads `entries()`; the shell bar and Processes read counters, and the closed drawer renders nothing and subscribes to nothing. | A closed drawer must cost nothing; `tests/terminal.panel.test.ts` refuses `entries` in the shell bar. | A hidden-but-mounted drawer. |
| The drawer windows its rows and COUNTS each row's height from its text (monospace, character wrapping, `TERM_LINE_H` 18 px). | Only the rows on screen mount, so 2500 lines cost one screen; counting needs no layout read. Measured in the app: 397 rows over 11 scroll positions, none taller or shorter than counted. | Measuring rows; a virtualisation library (a new dependency); rendering every line. |
| The autoscroll writes `scrollTop = totalH`; nothing reads `scrollHeight`. | Reading the layout forces the browser to lay the list out on every push. | The classic "scroll to scrollHeight". |
| The column count is measured from a hidden probe row in the rows' own font, only on resize; row heights count the exact printed head (`headText`). | A probe in another font miscounted every wrapped row; a locale's time string may differ in length from the nominal `PREFIX_COLS`. | A fixed prefix width; a probe span in the body's font. |
| A detail shows 12 lines, each cut at 1000 characters, plus a "… N more lines" line; Copy and Copy for AI keep the full text. | A one-line 100 KB response body would otherwise be a row thousands of pixels tall. | Unbounded details; a click-to-expand detail. |
| A scrolled-up view is anchored by entry id in code (`anchorAt` / `anchoredScrollTop`), and the body's `overflow-anchor` is off. | The spacers defeat the browser's native scroll anchoring; the reader's top line must stay put while old lines leave the full ring. | Native scroll anchoring. |
| The rows use the body's 13 px monospace (`font-size: inherit` on `.term-drawer .term-line`). | 11 px lines are unreadable on a 4K screen; the probe row is a `.term-line` too, so the counted width is always the drawn width. | A per-row font size that differs from the probe. |
| The log service is module-evaluated and always on; only the drawer is the plugin. | A disabled or failed Terminal plugin must never silence the narration. | Moving the `command.failed` subscription into `activate`. |
| The Terminal is a `shell-bottom` panel above a core shell bar, on every tab and the gate. | The drawer belongs to the plugin (no plugin, no drawer, the bar says so) while the bar is core chrome. | A core Terminal; a Terminal tab; a canvas-only panel. |
| The drawer is the key surface `terminal.drawer`, registered by the plugin, with no keys and extending the tab root. | After a click in the log, Delete, the arrows or F must never edit cards, while the tab's keys and Ctrl+Z still work; the surface leaves with the plugin. | A core surface for a plugin's panel; leaving the drawer outside every surface, where the last canvas click would keep the keys. |
| One bridge module subscribes to `*` and the action log on the app's behalf; the service subscribes to `command.failed` only. | "Log everything" must not depend on sixty call sites remembering to log. | Sprinkling `term.*` everywhere. |
| A topic is derived from the tag at push, never chosen by the writer. | Every writer gets a topic for free; a wrong topic is one table row, not a call-site hunt. | A `topic` argument on `term.*`. |
| Successful commands are narrated from the action log; failures stay with the service. | The action log already holds the bounded, secret-scrubbed params and the snapshot flag; narrating both would double every failure. | Subscribing to `command.completed`. |
| `settings.changed` narrates the key only; every payload is bounded to 2000 characters. | A value may be a secret; a 4 MB payload in a line is unreadable. | Logging values for non-secret keys. |
| Soft error codes warn; every other code errors; `BUSY` is soft. | "The caller got it wrong" is not "something broke"; a busy card is not a crash, and its detail says how to cancel or wait. The badge must mean something. | Every failure an error; `BUSY` at error level. |
| `terminal.entry` carries ids only, never the text. | A wildcard listener must not become a second log. | Full-entry payloads. |
| `terminal.clear` never clears the action log. | Audit data lives in the kernel (C17). | One clear for both. |
| The filters are commands and `terminal.read` exists. | An agent debugging the app needs the same view a person has (I18). | UI-only filters. |
| The search box commits after a 220 ms pause. | A filter per keystroke over 2500 lines is wasted work. | Filtering on every keystroke. |
| Search covers the text, the tag, the topic and the ids — never the detail. | The detail can be kilobytes; it is printed under the line anyway. | Searching everything. |
| The body reads like a terminal: black, monospace, `time.ms │ LEVEL │ tag │ text`, the detail printed under the line. | Two lines of one hitch must read as one (milliseconds); a detail behind a click is a click too many. | A stacked head / message layout with an expander; a pop-out window. |
| Copy for AI packs the entry, the last five actions, the engine banner, the version and the time as JSON. | One paste gives an assistant everything it needs to diagnose a line. | Copying the text alone. |
| A line with a `nodeId` is a link to its card; selecting text in it does not navigate. | The reader jumps from a symptom to the card; copying must not jump. | A separate "go to" button only. |
| An `ErrorBoundary` wraps the canvas and the tab separately and writes the crash to the Terminal. | A render error must not blank the window with nothing in the log; the bar and the Terminal must survive. | One boundary around the whole shell. |
| `ResizeObserver loop` window errors land as debug. | The browser simply re-lays the frame out; it is not a fault. | Counting it as an error. |
| The engine chip is read-only and opens Settings. | The switch is a money path behind a confirm; a chip toggle would have none. | A toggle on the chip. |
| The drawer is open by default; the choice persists per machine. | The Terminal is a first-class debugging surface. | Closed by default. |

### Processes and the status reads

| Decision | Why | What we rejected |
| --- | --- | --- |
| The tab has no commands of its own; every button dispatches a kernel command. | Cancel and show-node must be the same door for a person and an agent. | Tab-private handlers. |
| The registry is read through one cached snapshot invalidated by `run.*` events and a tick. | `getRuns()` copies; a fresh copy per render would re-render forever. | Subscribing React to the registry directly. |
| The `run.*` subscription is made in `activate` through `ctx.events`. | Deactivating the plugin must unsubscribe — the proof that contributions work. | A module-level subscription. |
| A run's status cell is the ONE presentation (`runStatusPresentation`), the same table the card's pill and the Navigator's dot read; it returns tokens (label, tone, glyph, detail, progress, cancel flag), never CSS. | One word, one tone and one glyph for a status everywhere; a new status without a branch fails the type check. | A per-surface glyph table and status text. |
| The presentation speaks the run's lane and verb ("Queued · 1 ahead", "Transcribing"). | "Queued" alone hides why a run waits; the verb says what the work is. | The bare status word. |
| Tones map to existing tokens (busy `--info`, ok `--ok`, warn, danger, muted `--text-faint`). | The theme gate refuses a new literal, and the meaning of each colour stays one. | New status colours. |
| Two status glyphs spin, both off the cards: the Processes table's running ring and the status bar chip's ring while a run runs (canvas chrome, outside React Flow's transformed layer). A status on a card, a Navigator row or the Inspector pill is static. | An infinite animation on a repeated canvas element repaints every frame; the status gate's animation rule names the only allowed selectors. | Spinners on cards and Navigator rows; a pulsing Navigator dot. |
| `stalled` is derived at read time; `unresponsive` is a stored flag; neither is a status. | A run's status is a kernel transition; a heartbeat verdict is a witness. | A `stalled` status in the transition table. |
| A history row shows its terminal status, never a stored live flag. | A flag speaks only while a run is live. | Showing "not responding" for a finished run. |
| The stale ticker exists only while runs do: armed once in host wiring, started on `run.created`, stopped when the registry is empty, `unref()`'d in Node. | Idle means idle — an empty registry holds no timer; `refreshStale` notifies only the cards that flipped. | A permanent 15 s interval; a React effect in the shell (it re-arms on remount). |
| The canvas status bar's chip counts live runs ("N running · M queued") from the registry, re-counted only on `run.created` / `run.statusChanged` / `run.finished`, and listens only while mounted. | `run.progress` arrives about five times a second and the chip does not show it. | Re-counting on `run.*`; the busy counter as a second chip beside it (two busy chips side by side would duplicate each other — the shell bar shows the busy counter). |
| A finished run keeps no cancel handle. | A Cancel button on a finished run could only fail. | Keeping the controller for symmetry. |
| Show-node switches to the run's canvas first, then the view, then focuses. | A run outlives tab switches; focusing on the wrong canvas misses. | Focusing straight away. |
| The history tail loads once per project (deduped), appends live on `run.finished`, buffers runs that finish mid-load. | Canvas switches inside a project fire `canvas.opened` too; a run finishing during the load would otherwise vanish. | Reloading on every canvas open. |
| `ensureRunVisible` refuses a foreign project's run. | A project's history must never show another project's run. | Any run by id. |
| The money section reads only through `spend.unfinished` / `spend.ledger`, reloads only while shown, and resolves a request only on a person's **Ask the provider** click. | Reads leave no audit line; a hidden tab re-reading the ledger after every probe would be waste; asking may send the same request again, which is a person's decision. | Reading the ledger store directly; asking automatically when the tab opens. |
| 2000 finished runs persist per store, 200 load into the panel, 50 rows draw at a time. | Bounded memory and a bounded read; the empty state says exactly this. | A full `getAll`. |
| The cards read kernel instruments only, never a slice store; the Terminal card reads `useTermCounts().total`. | Processes is a mirror of the kernel; a slice import would couple it, and a line read would cost O(ring). | Reading the Library or Studio stores; counting `entries()`. |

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
| `sync-skills` touches only folders whose `SKILL.md` carries the full marker prefix; the pre-commit hook writes, `npm run check` verifies with `--check`. | Hand-written skills must be untouchable by tooling; a bare-word marker would match prose and delete a hand-written skill. | Deleting any `bcv-plugin-*` folder blindly; build-time-only mirroring. |

### Debug HUD

| Decision | Why | What we rejected |
| --- | --- | --- |
| The sampler runs only while the HUD is on. | A debug tool must cost nothing when it is off. | Always-on sampling. |
| Every counter is declared ONCE in `COUNTERS`; the HUD, `debug.perf` and the bench read that list, and a gate test pins its order. | A counter a gate reads must exist under one name everywhere; a counter the bench cannot find fails its rule instead of passing silently. | Ad-hoc counter names per call site. |
| Counters keep a per-second value and a running total that never resets. | The HUD wants rates; the bench wants deltas between two moments of a scenario. | Rates only. |
| `window.__bcvPerf` is installed at module load in every build and is frozen, numbers only (build, list, totals, snapshot). | The bench must read counters on the production bundle without importing app modules. | A debug dispatch global (a security-posture change); dev-only counters. |
| The HUD shows a DEV / PROD build badge. | React's development build is several times slower at far zoom; a lag measured on DEV is not a lag the user sees. | Leaving the reader to guess the build. |
| `storeUpdates` counts the canvas store and the Studio timeline store. | A playhead written to a store per frame lands in the timeline store, which the canvas store alone never sees: measured, such a playhead makes about 310 store writes in 2 s of Inspector playback; the playhead as a clock makes 0 (the smoke allows at most 2). | Counting the canvas store alone. |
| The `media q` cell shows the media scheduler's waiting / running jobs (parked jobs count as waiting), the per-lane numbers in its tooltip, read once a second with the snapshot. | Idle must read `0/0` with no frame requested; a declared need with no handler is real waiting work. | Flat per-lane cells (ten more numbers); hiding parked jobs. |
| The peaks cell shows waveforms made / waveform records read this session. | A stored record read instead of a decode is the success case; "made 0 / read N" after a relaunch proves it. | Counting a per-URL memory cache. |
| The stores, the hub, the autosave and the media scheduler call `perf.count()`; heavy phases call `perf.span()`. | "Laggy" needs numbers before a fix, and a number without a name does not say what to fix. | React's Profiler (a no-op in production); a DevTools trace (the owner does not open DevTools). |
| The `busy` cell is the worst lateness of a 100 ms heartbeat. | It tells a JavaScript-bound lag (busy high) from a GPU-bound one (busy low, fps low). | Guessing from fps alone. |
| The HUD is a game overlay: fixed top-left, 14 px mono, values coloured by threshold, never a coloured background. | A red value on a red background in 10 px type is unreadable on a 4K screen. | A strip in the shell bar. |
| The "slowest 10 s" row lists named spans, worst per name with a count. | A hitch gets a name; forty identical moves fold into one row. | A flat list of every span. |
| Spans under 4 ms are dropped; at most 400 are kept. | Cheap by construction. | Unbounded spans. |
| The key is F8 on the key router's `chrome` surface, which runs before every other rule, on every tab, even inside a text field. | With `zoomHotkeysEnabled` on, the WebView keeps the browser's accelerator chords, so a Ctrl chord never reaches the page; F8 is no accelerator; a debug overlay is chrome, not editing. | Ctrl+Shift+D (Edge's "add all tabs to favourites"); turning `zoomHotkeysEnabled` off (kills the touchpad pinch). |
| `debug.perf` answers the snapshot, the counters, their totals and the build to agents. | An agent must read the same numbers a person sees. | A UI-only overlay. |
| The maths is pure and tested; the DOM parts are guarded. | The module must import in Node (vitest) and in headless code. | A browser-only module. |

### Shell, toasts, splash

| Decision | Why | What we rejected |
| --- | --- | --- |
| The shell bar is core chrome at the bottom of every tab and the gate; its Terminal button is disabled with an explanation when the plugin is off. | The door must always exist and must be honest. | A bar owned by the Terminal plugin. |
| The shell bar reads counters only. | It shows on every tab; reading lines would make every push cost a render of the whole bar. | Subscribing the bar to the log's lines. |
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
- No line lives in a React store: `useTerminal` is UI state only. Nothing but the open drawer reads `termLog.entries()`; the shell bar and Processes read counters. The drawer windows its rows with counted heights, renders memoised rows and never reads `scrollHeight` (`tests/terminal.panel.test.ts`).
- The log notifies at most once per animation frame and schedules nothing while nobody listens.
- The ring evicts the oldest non-error first; audit data lives in the action log and the run history, never only in the Terminal (C17). `terminal.clear` never touches the action log.
- A new tag gets a row in `TOPIC_OF_TAG`; a new narrated event gets a case in `narrateEvent` (unknown events already land as debug lines).
- Every log line, run and error is attributable (I13): the SDK stamps `pluginId`; the bridge stamps `commandId`.
- Every status a surface shows comes from the one presentation (`nodeStatusPresentation` / `runStatusPresentation`); no surface prints a raw status word. A stored flag is never a status. The stale ticker exists only while a run is active.
- Installed plugins live under `<appData>/plugins/<id>/` behind per-version consent; no plugin code runs before consent; the `plugins.*` management commands are UI-only (`plugins.list` excepted).
- Only the Settings plugin is essential; every other core plugin may be switched off and must degrade to placeholders.
- The Docs Hub renders from `marked` tokens, never `innerHTML`; a disabled or unconsented plugin's docs are not indexed; plugin docs are `docs/index.md` in Agent-Skills format; `scripts/sync-skills.mjs` mirrors them and `npm run check` fails on drift (I14).
- Kernel code (`src/kernel/docs/docsIndex.ts`, `src/kernel/services/settings.ts`, `secrets.ts`) touches no DOM and no Tauri; adapters are injected (I1, I4).
- The HUD samples only while shown; a new heavy phase is named with `perf.span`, never `console.time`; a new counter is a name in `COUNTERS`; `window.__bcvPerf` stays numbers only. F8 lives on the `chrome` surface and is never bound to a browser accelerator chord.
- Processes reads kernel instruments only (`runRegistry`, `mediaService.stats()`, the action log, the workers store, the Terminal's counters); `stalled` and `unresponsive` are never statuses.
- The static splash in `index.html` and `BootSplash.tsx` keep the same class names; a change to `--bg`, `--panel`, `--border-2`, `--text` or `--text-dim` is a change to the hand-written splash colours too.
- Boot registrations are idempotent (corner case C2): a settings section id is registered once (a duplicate throws); the bridge is installed once.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/plugins/settings/manifest.ts](../../src/plugins/settings/manifest.ts) | The Settings plugin manifest: the tab, its sections, its three commands, its docs. |
| [src/plugins/settings/index.ts](../../src/plugins/settings/index.ts) | Activation: the icon-only tab, the Plugins / Agent / Theme / Danger zone sections, the consent overlay, the commands. |
| [src/plugins/settings/SettingsView.tsx](../../src/plugins/settings/SettingsView.tsx) | The tab: sections from the registry, the sticky list with the scroll spy, the bounded column. |
| [src/plugins/settings/SettingsForm.tsx](../../src/plugins/settings/SettingsForm.tsx) | The generated form: draft fields, checkboxes, selects, masked secrets, the dangerous confirm box. |
| [src/plugins/settings/PluginsCard.tsx](../../src/plugins/settings/PluginsCard.tsx) | Every plugin's status, switches, install / reload / uninstall, and its form. |
| [src/plugins/settings/ConsentOverlay.tsx](../../src/plugins/settings/ConsentOverlay.tsx) | The per-version consent screen (`reviewPlugin`), a blocking key-router modal. |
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
| [src/shell/uiScale.ts](../../src/shell/uiScale.ts) | `scaleOf`, `applyUiScale` (WebView zoom / CSS zoom), `armUiScale`, `UI_SCALES`. |
| [src/media/inspectorPlayback.ts](../../src/media/inspectorPlayback.ts) | `kernel.inspectorPlayback`: `readInspectorPlayback`, `useInspectorPlayback`, `inspectorAutoPlay`. |
| [src/shell/InterfaceSettings.tsx](../../src/shell/InterfaceSettings.tsx) | The Interface section: the scale row and the Inspector playback row. |
| [src/canvas/navSettings.tsx](../../src/canvas/navSettings.tsx) | The Canvas navigation section. |
| [src/canvas/dockSettings.tsx](../../src/canvas/dockSettings.tsx) | The Dock items section. |
| [src/shortcuts/settingsSection.tsx](../../src/shortcuts/settingsSection.tsx) | The Shortcuts section (grouped by surface). |
| [src/docs/settingsSections.tsx](../../src/docs/settingsSections.tsx) | The Documents extra-word sections. |
| [src/plugins/library/settingsSection.tsx](../../src/plugins/library/settingsSection.tsx) | The Library hygiene section. |
| [src/plugins/terminal/log.ts](../../src/plugins/terminal/log.ts) | The log as a data service: `termLog` / `createTermLog` (two lanes, counters, channels, one notification per frame), `TERM_CAPACITY`, `topicOf`, `TOPIC_OF_TAG`, `TermEntry`, `TermCounts`. |
| [src/plugins/terminal/store.ts](../../src/plugins/terminal/store.ts) | The public API: `log`, `term`, `useTerminal` (UI state only), `useTermCounts` / `useUnseenErrors` / `useTermVersion` / `useTermChannels`, `unseenErrors`, `MAX`, `visibleEntries`, `entryMatches`, `formatEntry`, `SOFT_CODES`. |
| [src/plugins/terminal/termWindow.ts](../../src/plugins/terminal/termWindow.ts) | The drawer's windowing arithmetic: `TERM_LINE_H`, `DETAIL_MAX_LINES`, `DETAIL_LINE_MAX_CHARS`, `PREFIX_COLS`, `headText`, `rowLines`, `layoutRows`, `windowAt`, `anchorAt`, `anchoredScrollTop`, `detailLines`, `levelCol`, `tagCol`. |
| [src/plugins/terminal/TerminalPanel.tsx](../../src/plugins/terminal/TerminalPanel.tsx) | The drawer: filters, the windowed terminal-style body, Copy / Copy for AI / crosshair, `copyText`, the `data-surface="terminal.drawer"` root. |
| [src/plugins/terminal/ActionsPanel.tsx](../../src/plugins/terminal/ActionsPanel.tsx) | The action log view with Undo and Save recipe. |
| [src/plugins/terminal/commands.ts](../../src/plugins/terminal/commands.ts) | `terminal.toggle / clear / setChannel / setLevel / setTopic / setQuery / resetFilters / read`. |
| [src/plugins/terminal/manifest.ts](../../src/plugins/terminal/manifest.ts), [index.ts](../../src/plugins/terminal/index.ts) | The manifest and the activation (the `shell-bottom` panel, the `terminal.drawer` surface, the commands). |
| [src/plugins/terminal/docs/index.md](../../src/plugins/terminal/docs/index.md) | The plugin's Docs Hub page, with debugging recipes. |
| [src/state/logBridge.ts](../../src/state/logBridge.ts) | `installLogBridge`, `SKIPPED_EVENTS`, `narrateEvent`, `narrateAction`, `bounded`. |
| [src/shell/ShellBar.tsx](../../src/shell/ShellBar.tsx) | The bottom bar (counters only). |
| [src/shell/ErrorBoundary.tsx](../../src/shell/ErrorBoundary.tsx) | The per-surface crash card that logs to the Terminal. |
| [src/plugins/gen-kit/EngineChip.tsx](../../src/plugins/gen-kit/EngineChip.tsx) | The read-only engine chip. |
| [src/kernel/commands/actionLog.ts](../../src/kernel/commands/actionLog.ts) | The action log the Actions panel and the bridge read. |
| [src/plugins/processes/ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx) | The tab: cards, active / recent runs through the one presentation, workers, history, last actions. |
| [src/plugins/processes/historyTail.ts](../../src/plugins/processes/historyTail.ts) | The per-project history tail store. |
| [src/plugins/processes/SpendSection.tsx](../../src/plugins/processes/SpendSection.tsx), [spendFeed.ts](../../src/plugins/processes/spendFeed.ts) | The unfinished paid requests (Ask the provider) and the ledger's last lines; their module store. |
| [src/plugins/processes/index.ts](../../src/plugins/processes/index.ts), [manifest.ts](../../src/plugins/processes/manifest.ts) | Activation (the `run.*` and `canvas.opened` subscriptions) and the manifest. |
| [src/plugins/processes/docs/index.md](../../src/plugins/processes/docs/index.md) | The plugin's Docs Hub page. |
| [src/canvas/status/presentation.ts](../../src/canvas/status/presentation.ts) | `nodeStatusPresentation`, `runStatusPresentation`: the one status table. |
| [src/canvas/status/StatusPill.tsx](../../src/canvas/status/StatusPill.tsx) | `StatusPill` and `StatusGlyphIcon` (the glyphs Processes draws). |
| [src/canvas/status/runCounts.ts](../../src/canvas/status/runCounts.ts), [src/canvas/StatusBar.tsx](../../src/canvas/StatusBar.tsx) | The live-run counts and the canvas corner's "N running · M queued" chip (`runChipText`). |
| [src/canvas/status/staleTicker.ts](../../src/canvas/status/staleTicker.ts) | `createStaleTicker`, `STALE_TICK_MS`: the timer that exists only while runs do. |
| [src/kernel/runs/runRegistry.ts](../../src/kernel/runs/runRegistry.ts) | The run registry Processes reads (`getRuns`, `refreshStale`). |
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
| [src/debug/perf.ts](../../src/debug/perf.ts) | `PerfSampler`, `foldFrames`, `foldSpans`, `COUNTERS`, `BUILD`, `installPerfGlobal` (`window.__bcvPerf`), the `perf` singleton. |
| [src/debug/DebugHud.tsx](../../src/debug/DebugHud.tsx) | The overlay, `tone`, `FrameGraph`, the counters row and `media q`. |
| [src/commands/defs/debug.ts](../../src/commands/defs/debug.ts) | `debug.toggleHud`, `debug.perf`. |
| [src/shortcuts/keymap.ts](../../src/shortcuts/keymap.ts), [coreSurfaces.ts](../../src/shortcuts/coreSurfaces.ts) | The F8 key action and its binding on the `chrome` surface. |
| [src/media/mediaWiring.ts](../../src/media/mediaWiring.ts), [src/media/jobs/peaksJob.ts](../../src/media/jobs/peaksJob.ts) | The media scheduler `media q` reads and `mediaQueued` counts; `peaksStats` for the peaks cell. |
| [src/state/controller.ts](../../src/state/controller.ts), [src/state/canvasIndex.ts](../../src/state/canvasIndex.ts), [src/canvas/shell/lod.ts](../../src/canvas/shell/lod.ts), [src/plugins/studio/index.ts](../../src/plugins/studio/index.ts) | Named spans: `canvas.loadDoc` / `canvas.open (wall)` / `canvas.save (idb)`, `canvasIndex.build`, the LOD flips, `studio.refreshPool`; `perf.count("saves")`; `armUiScale()`. |
| [src/canvas/Toasts.tsx](../../src/canvas/Toasts.tsx), [src/state/appStore.ts](../../src/state/appStore.ts) | The toast component and `toast(text, action?)` / `ToastAction`. |
| [index.html](../../index.html), [src/BootSplash.tsx](../../src/BootSplash.tsx) | The static splash and the live one (`BOOT_STEPS`, `bootLabel`). |
| [src/BrollCanvasApp.tsx](../../src/BrollCanvasApp.tsx) | The boot chain; mounts the bridge, the shell bar, the boundaries, toasts, the HUD. |
| [src/styles.css](../../src/styles.css) | `--term-bg`, `--hud-bg`, `--hud-ok`, `--hud-warn`, the `.term-*`, `.hud*`, `.shell-*`, `.status-*`, `.boot*` rules. |
| [docs/handbook/settings.md](../handbook/settings.md), [theming.md](../handbook/theming.md), [agent-gateway.md](../handbook/agent-gateway.md), [runs-and-processes.md](../handbook/runs-and-processes.md), [installing-plugins.md](../handbook/installing-plugins.md), [plugin-author-quickstart.md](../handbook/plugin-author-quickstart.md) | The handbook pages the Docs Hub bundles for these areas. |
| [tests/settingsService.test.ts](../../tests/settingsService.test.ts), [pluginSettings.test.ts](../../tests/pluginSettings.test.ts), [secretsTauri.test.ts](../../tests/secretsTauri.test.ts), [flowSettings.test.ts](../../tests/flowSettings.test.ts), [corePluginSwitch.test.ts](../../tests/corePluginSwitch.test.ts) | Settings, secrets, the dangerous word, the core switch. |
| [tests/terminalLog.test.ts](../../tests/terminalLog.test.ts), [termWindow.test.ts](../../tests/termWindow.test.ts), [terminal.panel.test.ts](../../tests/terminal.panel.test.ts) | The two-lane ring against a recount over 10,000 pushes, one notification per burst, the windowing arithmetic, the drawer's grep gate. |
| [tests/terminalEvents.test.ts](../../tests/terminalEvents.test.ts), [pluginTerminal.test.ts](../../tests/pluginTerminal.test.ts), [logBridge.test.ts](../../tests/logBridge.test.ts) | The service, the drawer plugin, the bridge's narration and eviction. |
| [tests/nodeStatus.presentation.test.ts](../../tests/nodeStatus.presentation.test.ts), [staleTicker.test.ts](../../tests/staleTicker.test.ts) | The one presentation (Processes agrees with the node table); the ticker holds no timer while idle. |
| [tests/docsIndex.test.ts](../../tests/docsIndex.test.ts), [docsHubPlugin.test.ts](../../tests/docsHubPlugin.test.ts) | The pure index and the hub plugin. |
| [tests/debugPerf.test.ts](../../tests/debugPerf.test.ts), [media.wiring.test.ts](../../tests/media.wiring.test.ts) | `foldFrames`, `foldSpans`, the declared counters, `window.__bcvPerf`; the `media q` numbers. |
| [tests/history.test.ts](../../tests/history.test.ts) | The durable history the Processes tail reads. |

## Things that trip people up

- Adding a `term.info` for something the bridge already narrates (a command, an event, a run transition). The line appears twice. Check `narrateEvent` and `narrateAction` first; add a case there if the wording is wrong.
- Writing a Terminal line with a new tag and wondering why it lands under `app`. Add the tag to `TOPIC_OF_TAG`.
- Looking for the lines in `useTerminal.getState()`. They are not there: the store holds UI state only. Read `termLog.entries()` (or subscribe with `termLog.subscribe`), and in React prefer the counters (`useTermCounts`) unless you really draw lines.
- Subscribing a new chip or badge to `entries()`. Every push then costs that component a filter over 2500 lines. Read the counters; they are O(1).
- Changing the drawer's row font in CSS without the probe row. The probe is a `.term-line` so its width is the drawn width; a rule that styles only the visible rows makes every counted height wrong.
- Reading `scrollHeight` "just once" in the drawer. The grep gate refuses it; the counted total is the height.
- Expecting `terminal.clear` to empty the Actions chip. It never does; the action log is kernel audit data.
- Reading a secret with `ctx.settings.get`. It answers `undefined` by design; use `require` in the executor that needs it, and let `CONFIG_MISSING` reach the user.
- Naming a secret parameter `value` on a new command. The action log masks by name; call it `secret`.
- Dispatching `settings.set` for a dangerous value from a plugin or a test with the right word and getting `REJECTED`. Only `source: "ui"` may do it; that is the point.
- Registering a settings section twice. A taken id throws `BAD_MANIFEST`. Register at module evaluation (once per module load), guard with `listSettingsSections().some(...)`, or use `ctx.settingsSections.add` in `activate` (the host tracks and disposes it).
- Drawing a title inside a section component. The tab already draws the registry title; the section shows two.
- Looking for the `kernel` settings form on the Plugins card. There is none; `theme`, `uiScale`, `inspectorPlayback`, `dockItems`, `canvasInput`, `smoothZoom` and `zoomSpeed` have their own sections, `workerHash`, `soleAccounts` and `disabledCorePlugins` are set through `settings.set` and the plugin switches.
- Expecting `inspectorPlayback = play` to autoplay a sound card. It keeps each kind's default: a video plays, a sound waits for its button.
- Running the Settings health check from the page. A webview fetch to `127.0.0.1` always looks failed (CORS); the probe is `agent_selftest` in Rust.
- Binding the HUD (or anything) to a Ctrl chord that a browser uses. With `zoomHotkeysEnabled` on, WebView2 keeps its accelerators and the page never sees the key. F8 works; Ctrl+Shift+D does not.
- Wrapping a heavy phase in `console.time`. Nobody sees it. Use `perf.span(label, ms)` and read the HUD's slowest row.
- Adding a counter with `perf.count("myThing")`. It does not type-check: declare the name in `COUNTERS` first (the bench and `tests/debugPerf.test.ts` read that list).
- Judging smoothness on the DEV badge. React's development build is much slower; read the numbers with PROD.
- Reading a low fps as "JavaScript is slow". Check `busy` first: low busy with low fps is the GPU or the compositor.
- Expecting the sampler to have numbers while the HUD is hidden. `debug.perf` answers per-second zeros until the HUD has been on for a second; the totals always count.
- Putting a spinner on a status that shows on or near the canvas. The status gate's animation rule refuses an infinite animation outside its allowlisted off-canvas selectors.
- Putting the architecture guide, or a screenshot folder, under a glob the Docs Hub bundles. `docs/design/*.md` is top level only; `docs/architecture` is not bundled on purpose.
- Rendering docs with `innerHTML` "just for this page". The hub's safety rests on tokens-to-React; a raw HTML token is text.
- Editing `.claude/skills/bcv-plugin-<id>/SKILL.md` by hand. The next commit overwrites it; edit `src/plugins/<id>/docs/index.md`.
- Adding a card to Processes that reads a slice store. Read `runRegistry`, `mediaService.stats()`, the action log, the workers store or the Terminal's counters.
- Changing a splash colour token in `styles.css` and forgetting the hand-written colours in `index.html`. The static and the live splash must look identical.
- Giving a toast two buttons. The shape carries one `ToastAction`.

## Terms for the glossary

- **Settings section** — a card on the Settings tab registered through `registerSettingsSection` / `ctx.settingsSections.add`; the tab renders them by order.
- **SettingSpec** — one declared setting (`key`, `type`, `label`, `description`, `default`, `options`, `dangerous`); the manifest's list drives the form, the storage and the accessors.
- **Secret store** — the `SecretStore` adapter holding secrets: the OS keychain in the desktop app, an unencrypted, warned fallback elsewhere.
- **Dangerous setting** — a setting whose one value needs a typed confirm word and a human at the Settings tab; test mode off needs `SPEND`.
- **CONFIG_MISSING** — the error `require` throws when a setting is unset; its detail names the Settings path and the key.
- **Factory reset** — `settings.factoryReset { confirm: "RESET" }`: every preference, the action log, the run history, the settings and every registered database; secrets kept.
- **Interface scale** — `kernel.uiScale`, the WebView zoom (or CSS zoom) that draws the whole interface larger.
- **Inspector playback** — `kernel.inspectorPlayback`: `play` (select plays and loops a video, the default) or `still` (the poster until a click).
- **Log service (`termLog`)** — the always-on Terminal data service: two circular lanes, counters kept at every push, one notification per frame.
- **Lane** — one of the Terminal ring's two circular buffers, `errors` and `others`; eviction picks a lane, never scans.
- **Counted row height** — a Terminal row's height computed from its text (characters ÷ columns × 18 px), never measured.
- **Windowing** — rendering only the rows on screen between two spacers, so a 2500-line log costs one screen.
- **Log bridge** — the one module that narrates the action log, every hub event and window errors into the Terminal.
- **Topic** — a Terminal line's area of the app, derived from its tag by `topicOf`.
- **Channel** — the plugin that wrote a Terminal line, or `core`.
- **Ring** — the Terminal's 2500-line buffer that evicts the oldest non-error first.
- **Soft code** — an error code meaning "the caller got it wrong" (`BAD_PARAMS`, `NOT_FOUND`, `BUSY`, …); it warns rather than errors.
- **Copy for AI** — the button on a warning or error line that copies the entry, the last five actions, the engine banner and the version as JSON.
- **`terminal.drawer`** — the Terminal drawer's key surface: no keys, extends the tab root, so a click in the log keeps keys away from the cards.
- **Shell bar** — the bottom strip on every tab: the Terminal door, error / warning counts, the last line, pending work, the engine chip, the version.
- **Engine chip** — the read-only badge saying whether pixels come from the provider or the placeholder.
- **Error boundary** — the per-surface React catch that logs a render crash to the Terminal and offers "Reload this surface".
- **Status presentation** — the one table (`nodeStatusPresentation` / `runStatusPresentation`) that turns a status into label, tone, glyph and cancel flag for every surface.
- **Run chip** — the canvas status bar's "N running · M queued", counted from the run registry on lifecycle events only.
- **Stale ticker** — the 15 s timer that refreshes stall flags; it exists only while a run is active.
- **History tail** — the open project's persisted finished runs, loaded 200 at a time into Processes (2000 survive restarts).
- **Stalled / unresponsive** — a running run with no heartbeat for two minutes (derived) / the worker supervisor's verdict (a stored flag); neither is a status.
- **Docs index** — the parsed pages (`DocEntry`: frontmatter, title, headings with slugs, body) the Docs Hub searches.
- **Frontmatter** — the `---` block with `name` and `description` at the top of a docs page (the Agent-Skills format).
- **Docs-as-skills** — the mirror of plugin docs into `.claude/skills/bcv-plugin-<id>/` kept by `scripts/sync-skills.mjs`.
- **Debug HUD** — the F8 performance overlay: frame stats, the build badge, the declared counters, `media q`, the frame graph, the slowest named spans.
- **Declared counter** — a name in `COUNTERS` (`src/debug/perf.ts`); the HUD shows it, `debug.perf` answers it, the bench reads it.
- **`window.__bcvPerf`** — the frozen, read-only numbers object (build, counter list, totals, snapshot) the perf bench reads on any build.
- **Build badge** — the HUD's DEV / PROD cell; smoothness is judged on PROD.
- **`media q`** — the HUD cell with the media scheduler's waiting / running jobs; `0/0` while idle.
- **Span** — a named duration recorded with `perf.span(label, ms)`; the HUD lists the worst per name over ten seconds.
- **Busy** — the worst heartbeat lateness in the last second; high means JavaScript holds the main thread, low with a low fps means the GPU does.
- **Long task** — a main-thread block over 50 ms reported by the browser.
- **Toast** — a transient message with at most one action button.
- **Boot splash** — the loading screen `index.html` paints first and `BootSplash` continues with the named boot steps.
