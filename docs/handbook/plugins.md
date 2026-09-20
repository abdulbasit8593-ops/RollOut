---
name: bcv-handbook-plugins
description: How a B-Roll Canvas plugin is built and hosted (Phase 7, installed plugins Phase 8) — the folder, the manifest, activate(ctx) member by member, the three citizenship obligations the SDK enforces, contribution points (tabs, overlays, panels, node types, data types, themes, settings, settings sections, commands, docs), disabled and failed states, the core plugins, and installed third-party plugins behind consent; use when writing a plugin, converting a slice, or debugging why a plugin's tab or command is missing.
---

# Plugins (Phase 7 — the host is live)

**In one sentence:** a plugin is a folder with a *manifest* (data), an `activate(ctx)` function (code) and `docs/index.md`; the kernel's **host** gives it one `PluginContext`, and everything it registers through that context is tracked, attributed to it, and removed when it deactivates.

## Words first

- **Manifest** — the plain JSON that says what the plugin is and what it contributes. Shape: `PluginManifestSchema` in `src/kernel/protocol/manifests.ts` (strict — a typo is an error). `parsePluginManifest(json)` names every bad field and the fix.
- **Host** — `src/kernel/plugins/host.ts`: keeps the registered plugins, activates them in order, builds each one's context, contains failures. It is kernel code: DOM-free, store-free; everything app-specific is *injected* by `src/plugins/hostWiring.ts`.
- **PluginContext (`ctx`)** — the one object a plugin gets at activation. There is no other door.
- **Contribution** — something a plugin adds to the app through `ctx`: a tab, an overlay, a panel, a node type, a data type, a theme, a settings section, a command, an event listener, a run.
- **Citizenship contract** — the three things every plugin owes the user (Terminal, Processes, Docs). The SDK wires them; an author cannot forget.
- **Disposer** — a function that undoes one registration. The host keeps every disposer a context hands out.

## The folder

```text
src/plugins/<id>/
  manifest.ts      export const manifest: PluginManifest
  index.ts         export const activate: Activate; export { manifest }
  docs/index.md    Agent-Skills frontmatter (name, third-person description) + plain Markdown
  … its files (views, store, commands.ts)
```

Core plugins are listed in `src/plugins/registerCore.ts` (`CORE_PLUGINS`, dogfood order: processes → prompts → settings → terminal → docs-hub) and registered by `registerCorePlugins(host)` before boot. `DISABLED_CORE_PLUGINS` is the code-level switch: a listed plugin registers (Settings shows it as `disabled`) but never activates — its tab, overlay, panel and commands are simply absent. The USER-level switch (FP1-1 first-smoke fix) is the **Switch off / Switch on** button on each core plugin's card in Settings → Plugins: `plugins.disable`/`plugins.enable` route a bundled id to `src/plugins/corePluginSwitch.ts`, which flips the host entry and persists the choice in the kernel setting `disabledCorePlugins` (applied at boot BEFORE activation, so a switched-off plugin never runs); the Settings plugin itself is essential and refuses. A switched-off plugin's node types render as I20 placeholders until it is switched back on. Installed plugins (a folder under app data, discovered by `src/kernel/plugins/installed.ts`, enabled behind a per-version consent screen) landed in Phase 8 — see `installing-plugins.md` for the user's side and `plugin-author-quickstart.md` for the author's.

## The manifest

```json
{
  "id": "weather-gen", "namespace": "weatherGen", "name": "WeatherGen", "version": "0.1.0", "apiVersion": 1,
  "contributes": {
    "tabs": [{ "id": "weather", "title": "Weather", "order": 35, "scope": "global", "icon": "Cloud" }],
    "commands": ["weatherGen.fetch"],
    "settings": [{ "key": "apiKey", "type": "secret", "label": "API key", "description": "OpenWeather key", "required": true }],
    "settingsSections": [{ "id": "weather", "title": "Weather", "order": 70 }],
    "themes": [{ "id": "storm", "name": "Storm" }],
    "nodeTypes": [ … a NodeTypeManifest, see node-types.md … ],
    "docs": { "entry": "docs/index.md", "title": "WeatherGen" }
  }
}
```

- `id` is kebab-case (folders, storage keys `<id>.<key>`, the keychain service `bcv/<id>`); `namespace` is camelCase — every command and event the plugin registers starts with `<namespace>.`.
- `contributes.*` is what the plugin *declares*. The host does not act on the declaration alone: `activate(ctx)` makes the registrations (so the tab can carry its React component, which JSON cannot). Declaring keeps Settings → Plugins honest ("contributes 1 tab, 1 command") and is EXACTLY what the consent screen lists for an installed plugin (Phase 8) — the manifest is the promise, `activate` keeps it.
- A manifest cannot say it is trusted: the host stamps `trust: "core" | "trusted"` and `origin: "bundled" | "appData"`.

## `activate(ctx)` — the context, member by member

```ts
export const activate: Activate = (ctx) => {
  ctx.tabs.add({ id: "weather", title: "Weather", order: 35, scope: "global", icon: "Cloud", component: WeatherView });
  ctx.commands.register({ name: "fetch", … }, handler);          // becomes weatherGen.fetch
  ctx.nodeTypes.register(weatherNode, { WeatherNode }, executor);  // manifest + components + how to run it
  ctx.log.info("ready");
  return () => { /* optional: your own teardown; the host removes every registration anyway */ };
};
```

| Member | What it does | What the SDK guarantees |
| --- | --- | --- |
| `ctx.id`, `ctx.namespace`, `ctx.manifest` | who you are | — |
| `ctx.log.debug/info/warn/error(text, detail?)` | write to the Terminal | tag = your id, `ctx.pluginId` stamped; the Terminal's channel dropdown filters by it |
| `ctx.commands.register(spec, handler)` | a command | a bare verb is namespaced (`fetch` → `weatherGen.fetch`); a foreign namespace throws `BAD_COMMAND_NAME`; a throw inside the handler comes back as `{ ok: false, error }` and is narrated |
| `ctx.commands.dispatch(name, params)` | call any command | `source: "plugin"` + your id on the action log and every event the command emits |
| `ctx.commands.has(name)` | feature detection | — |
| `ctx.events.on(pattern, cb)` | listen to anything (`canvas.*`, `run.*`, `*`) | disposed on deactivate |
| `ctx.events.emit(name, payload)` | announce | a bare noun is namespaced (`fetched` → `weatherGen.fetched`), a foreign namespace throws `BAD_EVENT_NAME`; `pluginId` stamped; in DEV a secret-looking value throws `BAD_PAYLOAD` (C30) |
| `ctx.runs.start(kind, label, opts?)` → `RunHandle` | a unit of work | the kernel creates the `RunRecord` under your id and moves it to `running`; you `progress(pct, note)`, `done()` or `fail(err)` (`fail` logs the error under your channel); when the user hits ✕ the run is `cancelled` at once and `signal` aborts — a late `done`/`fail` is ignored (`run.finished`); deactivating the plugin cancels its runs |
| `ctx.tabs.add({ id, title, order?, scope?, icon?, iconOnly?, component })` | a top-bar tab | rendered by the shell while it is the visible view; `view.set` accepts its id |
| `ctx.ui.overlay(id, component)` | mounted once at the app shell (pickers, modals) | — |
| `ctx.ui.toast(msg, level?)` | a toast | — |
| `ctx.ui.dialog({ title, subtitle?, body, actions, width? })` / `ctx.ui.prompt({ title, label?, value? })` / `ctx.ui.confirm({ title, message?, okLabel?, danger? })` | the app's popup (2026-09-17): a styled box with a close ×, Escape and a click outside; the ACTIONS are yours (an action's `run` may return false to keep it open); `prompt` resolves the text or null, `confirm` true / false | never a browser prompt / confirm |
| `ctx.nodeMenus.add({ id, order?, items({ clicked, nodes }) })` | rows in a card's right-click menu (2026-09-17), decided from the clicked card and the selection — the sequence node's "Edit in a new sequence" | removed on deactivate; return [] for nothing |
| `ctx.inspector.registerPreview({ id, appliesTo, component, order? })` | the Inspector's preview aside for the nodes `appliesTo` matches (2026-09-17) — a `{ nodeId }` component; the sequence card's player | wins over MediaView for those nodes |
| `ctx.ui.dialog({ title, subtitle?, body, actions, width? })` / `ctx.ui.prompt({ title, label?, value? })` / `ctx.ui.confirm({ title, message?, okLabel?, danger? })` | the app's popup (2026-09-17): a styled box with a close ×, Escape and a click outside; the ACTIONS are yours (an action's `run` may return false to keep it open); `prompt` resolves the text or null, `confirm` true / false | never a browser prompt / confirm |
| `ctx.nodeMenus.add({ id, order?, items({ clicked, nodes }) })` | rows in a card's right-click menu (2026-09-17), decided from the clicked card and the selection — the sequence node's "Edit in a new sequence" | removed on deactivate; return [] for nothing |
| `ctx.inspector.registerPreview({ id, appliesTo, component, order? })` | the Inspector's preview aside for the nodes `appliesTo` matches (2026-09-17) — a `{ nodeId }` component; the sequence card's player | wins over MediaView for those nodes |
| `ctx.panels.add({ id, slot: "canvas-right" \| "shell-bottom" \| "canvas-bottom", component })` | a panel beside the canvas (the Inspector), a drawer above the shell bar on every tab (the Terminal), or a strip under the canvas on the Canvas tab (the Studio's canvas timeline, 2026-09-17) | — |
| `ctx.nodeTypes.register(manifest, components, executor?)` | a node type (see node-types.md) | the components register under the names the manifest uses; `gen.run` on such a node runs the executor inside a kernel run under your id |
| `ctx.dataTypes.register(m)` | a data type | — |
| `ctx.themes.register({ id, name, tokens, fontFaces?, css? })` | a theme (see theming.md) | — |
| `ctx.settings.get/set/require/onChange` | your declared settings | `require` throws `CONFIG_MISSING` naming the Settings path; `set` on a `dangerous` value needs its confirm word |
| `ctx.settingsSections.add({ id, title, order?, component })` | a card in Settings | the tab draws the card and its `title` (and lists it in the sticky section nav) — your component renders only the body |
| `ctx.inspectorSections.add({ id, tab, order?, appliesTo, title, component })` | a section of the canvas Inspector (FP1-2; see inspector.md) | shown only for nodes `appliesTo` matches (nodeTypes / dataTypes decided from the manifest / predicate); removed on deactivate; declare it in `contributes.inspectorSections` too |
| `ctx.sidebarPanels.add({ id, title, icon?, order?, component })` | a panel of the LEFT dock (FP1-4; see sidebar-and-dock.md) | one panel open at a time, an icon in the strip (`icon` = a lucide name the host resolves); removed on deactivate; declare it in `contributes.sidebarPanels` too |
| `ctx.inspector.registerSection(spec)` / `ctx.sidebar.registerPanel(spec)` | FP1-6 sugar — the same two registrations under the spec's names | identical to `inspectorSections.add` / `sidebarPanels.add` |
| `ctx.keys.register([{ id, label, def }])` | FP2-4: rebindable key actions — `id` must start with your namespace, `def` is the default combo ("Ctrl+B", "Shift+Z", "ArrowLeft"); Settings → Shortcuts lists them and `matchesKey(e, id)` resolves the user's binding; removed on deactivate | your surface installs its own capture-phase keydown listener and walks its table with `matchesKey` (the Studio timeline is the model — `src/plugins/studio/timeline/keys.ts`); a key that undoes your own document goes through an undo provider (`registerHistoryProvider`) so Ctrl+Z / `history.undo` reach it |
| `ctx.project.current()` / `ctx.project.onChange(cb)` | the open project's id, and a listener for changes (FP1-6) | the host injects the projects store — the kernel never reads it; the listener dies with the plugin |
| `ctx.databases.open(name, { version, stores })` | a plugin-owned IndexedDB database (FP1-6) | a thin `idb` wrapper (`get / getAll / put / delete / clear / count / close`); `name` must start with `broll-<pluginId>` (REJECTED otherwise); it joins the factory-reset list at once and is closed when the plugin deactivates |
| `ctx.media.useUrl(handle)` | the media URL HOOK for plugin React code (FP1-6) | the app's own `useMediaUrl` — a handle's displayable URL, re-resolving when the cache replaces it; installed bundles get it as `BCV.useMediaUrl` |
| `ctx.media` | the media plane (`url`, `posterUrl`, `meta`, `stats`, `pool` — Phase 9: the ready-video pool of the open canvas) — handles only, never `configure` | — |
| `ctx.storageBlobs(prefix)` | the shared blob store under `<id>:…` keys | a foreign prefix is `REJECTED` (core plugins keep legacy prefixes the host allow-lists — `prompts` → `promptimg:`) |
| `ctx.kernel.getRuns / getSnapshot` | read the kernel | — |
| `ctx.plugins.list()` | every plugin's status | — |

Everything registered through `ctx` is remembered; `deactivate` waits for a pending `activate`, runs your returned function first, then every disposer in reverse (each contained), cancels your still-active runs, and emits `plugin.deactivated`. A ctx you kept a reference to is refused afterwards (`NOT_AVAILABLE`) — a plugin cannot leak past its own teardown.

**Register in `activate`, never at module evaluation.** The FP1-1 review round made this a rule with a story: the provider plugin used to register its node types and wire client when its module loaded, so DISABLING it removed the Settings section while Run still hit the wire. The pattern now (see `google-flow-nodes/index.ts`): export *arm* functions that register and return disposers, call them inside `activate`, return the combined disposer as your Deactivate. When a plugin with node types deactivates, its nodes on open canvases render the **I20 placeholder** (`UnknownNode` — data, position and edges preserved byte for byte, an Open Settings button); re-enabling restores the real cards. See [node-types.md](node-types.md).

## The three obligations (I13) — and what a throw does

1. **Terminal.** Lines carry your id; the Terminal's channel dropdown lists every plugin that has written one. A throw in `activate` marks you `failed`: `plugin.failed { pluginId, error }` is emitted, an error line lands under your channel, what you had registered so far is removed, and the NEXT plugin still activates. Settings → Plugins shows the error with its detail and a Copy button.
2. **Processes.** Every `ctx.runs.start` is a row in the Processes tab with Cancel (which cancels it immediately, whatever your executor does later); a run you never finish shows as stalled after two minutes.
3. **Docs.** `contributes.docs` names `docs/index.md`; the Docs Hub shows it while the plugin is enabled, and `scripts/sync-skills.mjs` mirrors in-repo plugin docs into `.claude/skills/` on every commit (Phase 8).

## The canonical error

```text
KernelError { code: "CONFIG_MISSING", message: 'WeatherGen needs "API key" to be set.',
              detail: "Set it in Settings → Plugins → WeatherGen → API key. The node cannot run without it. (setting: weather-gen.apiKey)" }
```

`ctx.settings.require("apiKey")` throws exactly this; thrown inside an executor it fails the run, is narrated under the plugin's channel, and the Processes row shows it.

## The core plugins today

| Plugin | Contributes | Note |
| --- | --- | --- |
| `processes` | tab | the first conversion — zero coupling |
| `prompts` | tab, overlay `prompt-picker`, 4 commands | picker state behind `prompts.openPicker`; images under the legacy `promptimg:` prefix; the docs branch dispatches `docs.setMasterPromptText` |
| `settings` | tab (icon-only), sections Plugins / Agent / Theme / Danger zone, 3 commands (the provider section moved to google-flow-nodes in FP1-1) | sections from other slices come through the kernel service `registerSettingsSection` |
| `terminal` | panel `canvas-right`, 3 commands | the log SERVICE stays always-on; only the panel is the plugin |
| `docs-hub` | tab `docs-hub`, 3 commands, event `docsHub.indexed` | one search over the handbook + every enabled plugin's docs (Phase 8) |
| `library` | global tab `library`, left-dock panel `library`, Inspector section `library-meta`, settings card `library-hygiene`, 5 commands, database `broll-library` | FP1-6: a converted SLICE — core reaches it only through the seam `src/state/libraryAccess.ts` (Documents, the rename mirror, the fullscreen viewer, the controller); its data model is protocol; the clip editor went, the preview pane is MediaView; its docs are the plugin's `docs/index.md` |
| `sequence-node` | node type `seq.sequence` + data type `sequence`, 5 `seq.*` commands, an Inspector preview (the sequence card's player), rows in the card menu, database none (its documents are the Studio's) | 2026-09-17: a multi-track timeline as a CARD on the canvas; imports the Studio plugin's stores on purpose (the document is the Studio's — one engine) |
| `sequence-node` | node type `seq.sequence` + data type `sequence`, 5 `seq.*` commands, an Inspector preview (the sequence card's player), rows in the card menu, database none (its documents are the Studio's) | 2026-09-17: a multi-track timeline as a CARD on the canvas; imports the Studio plugin's stores on purpose (the document is the Studio's — one engine) |
| `studio` | project tab `studio`, 79 commands (timeline, layout, Media pane, compound clips — openable in isolation, export, clip properties, the canvas timeline) + the canvas-bottom panel, database `broll-studio` | THE REFERENCE PLUGIN (Phase 9): every KERNEL interaction via the public ctx (zero kernel singletons) — the pool via `ctx.media.pool()`, sequences, playback as one cancellable run; its app-layer exceptions are named in its docs |

Documents and the Canvas are not plugins yet — their coupling inventories are in chapter 17 (the Phase 10+ backlog; the Library's entry closed in FP1-6).

## Where things are enforced

- `tests/pluginHost.test.ts` — the host and every ctx member; `tests/pluginPrompts/Settings/Terminal.test.ts` — the conversions; `tests/tabsRegistry.test.ts` — tabs and the literal audit.
- `tests/kernelImports.test.ts` — `src/kernel/plugins/` imports no React/Tauri/zustand/slice (`plugins` is itself a slice the kernel may not import).
- `tests/commandGate.test.ts` — a plugin's `.tsx` dispatches commands, never calls a doorway.

## Installed plugins (Phase 8)

A third-party plugin is a folder under `<appData>/plugins/<id>/`: `plugin.json` (this same manifest, as JSON — optionally with `author` and `description` for the consent screen), ONE self-contained ES-module `ui/bundle.js`, `docs/`, `assets/`. The loader (`src/kernel/plugins/installed.ts`, adapters injected by `src/plugins/installedWiring.ts`) validates with `parsePluginManifest`, registers with `trust: "trusted"`, `origin: "appData"`, and imports the bundle LAZILY from a blob: URL at first activation — no plugin code runs before the user consents, and a version change re-asks. Components come from `globalThis.BCV` (`{ React, h, Fragment }` — the host's own React). Enable/disable/reload/uninstall are the `plugins.*` commands (UI-only, except `plugins.list`). The old one-phase shims (`src/terminal/terminalStore.ts`, `src/prompts/*`, `src/processes/ProcessesView.tsx`, `src/docs/SettingsView.tsx`) are gone — importers use the plugin paths. The walkthrough: `plugin-author-quickstart.md`; the working example: `examples/plugins/storm-theme/`.
