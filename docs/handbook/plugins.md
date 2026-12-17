---
name: bcv-handbook-plugins
description: How a B-Roll Canvas plugin is built and hosted — the folder, the manifest, activate(ctx) member by member, the three citizenship obligations the SDK enforces, contribution points (tabs, overlays, panels, node types, data types, themes, settings, settings sections, Inspector sections, dock panels, key actions, commands, docs), disabled and failed states, the core plugins with their command counts, and installed third-party plugins behind consent; use when writing a plugin, converting a slice, or debugging why a plugin's tab or command is missing.
---

# Plugins

## Purpose

A **plugin** is the unit everything visible in B-Roll Canvas is made of. A plugin is a folder with a *manifest* (plain data that says what the plugin is and what it adds), an `activate(ctx)` function (code that makes those additions) and a `docs/index.md` page. The tabs at the top of the app, the Terminal drawer, the Studio, the Library, the generation provider and the local model nodes are all plugins; the app shell is a frame that renders whatever plugins contribute.

The goal is that a feature can be added, switched off, or shipped by a third party **without editing the app's source**. When the user switches a plugin off, its tabs, commands, themes and node types must go away completely; when it is on, its work must show in the Terminal and the Processes tab under its own name; and its documentation must appear in the Docs Hub. An author must not be able to forget any of that.

We achieve it with one object: the **host** (`src/kernel/plugins/host.ts`) hands every plugin a single `PluginContext` (`ctx`) at activation, and there is no other door into the app. Every registration made through `ctx` is remembered by the host and undone when the plugin deactivates. The three citizenship obligations (Terminal, Processes, Docs) are wired inside `ctx`, not left to diligence. The host is kernel code, free of the DOM and of stores; everything app-specific is injected by `src/plugins/hostWiring.ts`.

Core plugins ship inside the app and are registered in a fixed order at boot. Installed plugins live in a folder under the app's data directory and run only after the user reads a consent screen for that exact version. Both kinds go through the same host and the same manifest schema, so a third-party plugin has exactly the powers a core plugin has.

## Words first

- **Manifest** — the plain JSON that says what the plugin is and what it contributes. Shape: `PluginManifestSchema` in `src/kernel/protocol/manifests.ts` (strict — a typo is an error). `parsePluginManifest(json)` names every bad field and the fix, and also checks that every declared command starts with the plugin's namespace.
- **Host** — `src/kernel/plugins/host.ts`: keeps the registered plugins, activates them in order, builds each one's context, contains failures. It is kernel code: DOM-free, store-free; everything app-specific is *injected* by `src/plugins/hostWiring.ts`.
- **PluginContext (`ctx`)** — the one object a plugin gets at activation. There is no other door.
- **Contribution** — something a plugin adds to the app through `ctx`: a tab, an overlay, a panel, a node type, a data type, a theme, a settings section, an Inspector section, a dock panel, a key action, a command, an event listener, a run.
- **Citizenship contract** — the three things every plugin owes the user (Terminal, Processes, Docs). The SDK wires them; an author cannot forget.
- **Disposer** — a function that undoes one registration. The host keeps every disposer a context hands out.
- **Arm function** — a function that performs a registration and returns its disposer. Plugins call their arm functions inside `activate` and return the combined disposer.

## The folder

```text
src/plugins/<id>/
  manifest.ts      export const manifest: PluginManifest
  index.ts         export const activate: Activate; export { manifest }
  docs/index.md    Agent-Skills frontmatter (name, third-person description) + plain Markdown
  … its files (views, store, commands.ts)
```

Core plugins are listed in `src/plugins/registerCore.ts` (`CORE_PLUGINS`, in this order: processes → prompts → settings → terminal → docs-hub → studio → library → google-flow-nodes → python-models → sequence-node → knowledge → verify → production → replay → fal-provider — the harness plugins last, so the provider `replay` adds registers after the existing one and that one stays the active provider) and registered by `registerCorePlugins(host)` before boot. `node scripts/scaffold.mjs <id> "<Name>"` stamps a new core plugin's skeleton (manifest, entry, docs page, test).

Two switches exist for a core plugin:

- `DISABLED_CORE_PLUGINS` (a code-level set, empty by default): a listed plugin registers (Settings shows it as `disabled`) but never activates — its tab, overlay, panel and commands are simply absent.
- The **Switch off / Switch on** button on each core plugin's card in Settings → Plugins (the user-level switch): `plugins.disable` / `plugins.enable` route a bundled id to `src/plugins/corePluginSwitch.ts`, which flips the host entry and persists the choice in the kernel setting `disabledCorePlugins` (a comma-separated id list). `activatePlugins()` applies the stored list BEFORE activation, so a switched-off plugin never runs. The Settings plugin itself is essential (`ESSENTIAL_CORE_PLUGINS`) and refuses to be switched off — it is the only place a plugin can be switched back on. A switched-off plugin's node types render as I20 placeholders until it is switched back on.
- **Retired core plugins** (`RETIRED_CORE_PLUGINS` in `corePluginSwitch.ts`, today only `prompts`): at the first boot that knows the id, `applyStored()` adds it to `disabledCorePlugins` and to the marker setting `retiredCorePlugins`. After that the marker keeps the person's choice: switch it on in Settings and it stays on. Nothing is deleted.

Installed plugins (a folder under app data, discovered by `src/kernel/plugins/installed.ts`, enabled behind a per-version consent screen) are covered by [installing-plugins.md](installing-plugins.md) for the user's side and [plugin-author-quickstart.md](plugin-author-quickstart.md) for the author's.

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

- `id` is kebab-case (folders, storage keys `<id>.<key>`, the keychain service `bcv/<id>`); `namespace` is camelCase — every command and event the plugin registers starts with `<namespace>.`. `author` and `description` are optional and appear on the consent screen and in the Docs Hub sidebar. `version` is semver; `apiVersion` must be `1`.
- `contributes.*` may hold `commands`, `tabs`, `nodeTypes`, `dataTypes`, `themes`, `settings`, `docs`, `settingsSections`, `inspectorSections` and `sidebarPanels`. It is what the plugin *declares*. The host does not act on the declaration alone: `activate(ctx)` makes the registrations (so the tab can carry its React component, which JSON cannot). Declaring keeps Settings → Plugins honest ("contributes 1 tab, 1 command") and is EXACTLY what the consent screen lists for an installed plugin — the manifest is the promise, `activate` keeps it.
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
| `ctx.events.emit(name, payload)` | announce | a bare noun is namespaced (`fetched` → `weatherGen.fetched`), a foreign namespace throws `BAD_EVENT_NAME`; `pluginId` stamped; a secret-looking value (a string under a key named `secret`, `apiKey`, `token`, `password`…) throws `BAD_PAYLOAD` (C30) |
| `ctx.runs.start(kind, label, opts?)` → `RunHandle` | a unit of work | the kernel creates the `RunRecord` under your id (stamped with the open project) as **`queued`**; you call `started()` when the work really begins (the first `progress(pct, note)` starts it too; `done()` on a still-queued run ends it with a 0 ms duration), then `done()` or `fail(err)` (`fail` logs the error under your channel); `setUnresponsive(flag)` mirrors a worker's missed-heartbeat verdict. `opts`: `nodeId` makes it that card's live status (`canvasId` defaults to the canvas open at this moment and is on the handle; a second run on the card is `BUSY`), `verb` the running word, `lane` the queue it waits in (Processes shows "N ahead"), `settles:false` = the outcome stays a toast. When the user hits ✕ the run is `cancelled` at once and `signal` aborts — a late `done`/`fail` is ignored (`run.finished` fires once); deactivating the plugin cancels its runs |
| `ctx.tabs.add({ id, title, order?, scope?, icon?, iconOnly?, component })` | a top-bar tab | rendered by the shell while it is the visible view; `view.set` accepts its id; `icon` is a lucide icon name the host resolves; the host also registers the tab's KEY ROOT `tab:<id>` (no keys of its own — add yours with `ctx.surfaces.addBindings`) and removes it with the tab |
| `ctx.ui.overlay(id, component)` | mounted once at the app shell (pickers, modals) | — |
| `ctx.ui.toast(msg, level?)` | a toast | — |
| `ctx.ui.dialog({ title, subtitle?, body, actions, width? })` / `ctx.ui.prompt({ title, label?, value? })` / `ctx.ui.confirm({ title, message?, okLabel?, danger? })` | the app's popup: a styled box with a close ×, Escape and a click outside; the ACTIONS are yours (an action's `run` may return false to keep it open); `prompt` resolves the text or null, `confirm` true / false | never a browser prompt / confirm |
| `ctx.nodeMenus.add({ id, order?, items({ clicked, nodes }) })` | rows in a card's right-click menu, decided from the clicked card and the selection — the sequence node's "Edit in a new sequence" | removed on deactivate; return `[]` for nothing |
| `ctx.panels.add({ id, slot, component })` | `slot` is `"canvas-right"` (a panel beside the canvas — the Inspector), `"shell-bottom"` (a drawer above the shell bar on every tab — the Terminal) or `"canvas-bottom"` (a strip under the canvas on the Canvas tab — the Studio's canvas timeline) | — |
| `ctx.nodeTypes.register(manifest, components, executor?, runOpts?)` | a node type (see [node-types.md](node-types.md)) | the components register under the names the manifest uses; `gen.run` on such a node runs the executor inside a kernel run under your id (opened with `runOpts` `{ lane?, verb? }` — a worker-riding executor waits in `worker:<workerId>`); the React Flow node-type table re-derives from the kernel registry |
| `ctx.dataTypes.register(m)` | a data type | removed on deactivate |
| `ctx.themes.register({ id, name, tokens, fontFaces?, css? })` | a theme (see [theming.md](theming.md)) | removed on deactivate; if it was the active theme the default is re-applied and `theme.changed` is emitted |
| `ctx.settings.get/set/require/onChange` | your declared settings | `require` throws `CONFIG_MISSING` naming the Settings path; `set` on a `dangerous` value needs its confirm word |
| `ctx.settingsSections.add({ id, title, order?, component })` | a card in Settings | the tab draws the card and its `title` (and lists it in the sticky section nav) — your component renders only the body |
| `ctx.inspectorSections.add({ id, tab, order?, appliesTo, title, component })` | a section of the canvas Inspector (see [inspector.md](inspector.md)) | shown only for nodes `appliesTo` matches (nodeTypes / dataTypes decided from the manifest / predicate); removed on deactivate; declare it in `contributes.inspectorSections` too |
| `ctx.sidebarPanels.add({ id, title, icon?, order?, component })` | a panel of the LEFT dock (see [sidebar-and-dock.md](sidebar-and-dock.md)) | one panel open at a time, an icon in the strip (`icon` = a lucide name the host resolves); removed on deactivate; declare it in `contributes.sidebarPanels` too |
| `ctx.inspector.registerSection(spec)` / `ctx.sidebar.registerPanel(spec)` | the same two registrations under shorter names | identical to `inspectorSections.add` / `sidebarPanels.add` |
| `ctx.inspector.registerPreview({ id, appliesTo, component, order? })` | the Inspector's preview aside for the nodes `appliesTo` matches — a `{ nodeId }` component; the sequence card's player | wins over MediaView for those nodes; removed on deactivate |
| `ctx.keys.register([{ id, label, def }])` | rebindable key actions — `id` must start with your namespace, `def` is the default combo ("Ctrl+B", "Shift+Z", "ArrowLeft"); Settings → Shortcuts lists them and a binding's `match: { action: id }` resolves the user's combo at press time; removed on deactivate | the keys themselves are bindings on your key surface (`ctx.surfaces`, next row) — never a keydown listener of your own (the Studio timeline is the model — `src/plugins/studio/timeline/keys.ts` + `surfaces.ts`); a key that undoes your own document goes through an undo provider (`registerHistoryProvider`) and your surface's `history`, so Ctrl+Z / `history.undo` reach it |
| `ctx.surfaces.register({ id, label, extends?, history?, defaultFor?, bindings })` / `ctx.surfaces.addBindings(surfaceId, bindings)` / `ctx.surfaces.pushModal({ id, block, bindings })` / `ctx.surfaces.activate(id)` | the key router's SDK: a KEY SURFACE is a region whose DOM root carries `data-surface="<id>"` and owns a key table while it is the one last clicked (Space: the one under the pointer); `addBindings` puts rows on a surface you do not own (a core one such as `tab:canvas`, or a tab root `tab:<id>`); `pushModal` puts a key table on top of every surface while your modal is open (the returned function closes it; `block: true` = nothing below it acts); `activate` hands the keys to a surface a gesture just opened (the Library preview) | surface, modal and binding ids must start with your namespace (a bare modal id is namespaced for you) — anything else throws `BAD_MANIFEST`; every binding declares `repeat` and exactly one of `run` / `hold`, and a `run` answering null leaves the key unconsumed; everything is removed on deactivate (open modals popped, holds released). The rules: [the key router](../architecture/16-shortcuts-tests-and-styling.md) |
| `ctx.project.current()` / `ctx.project.onChange(cb)` | the open project's id, and a listener for changes | the host injects the projects store — the kernel never reads it; the listener dies with the plugin |
| `ctx.databases.open(name, { version, stores })` | a plugin-owned IndexedDB database | a thin `idb` wrapper (`get / getAll / put / delete / clear / count / close`); `name` must be `broll-<pluginId>` or start with `broll-<pluginId>-` (REJECTED otherwise); it joins the factory-reset list at once and is closed when the plugin deactivates (an open that finishes after deactivation is closed and refused) |
| `ctx.media.useUrl(handle)` | the media URL HOOK for plugin React code | the app's own `useMediaUrl` — a handle's displayable URL, re-resolving when the cache replaces it; installed bundles get it as `BCV.useMediaUrl` |
| `ctx.media` | the media plane (`url`, `posterUrl`, `meta`, `stats`, `pool` — the ready-media pool of the open canvas) — handles only, never `configure` | — |
| `ctx.media.usePicture(sourceKey, { owner, tier?, priority? })` | a stored picture (a poster key, or an image's own stored bytes) at a TIER — `thumb` (the 480 px card thumbnail, made once and kept; the default) or `poster` (the 1280) — as `{ url, state }` | a need on the media scheduler, answered in its one flush per frame and released on unmount; the host prefixes `owner` with your plugin id, so name it per mounted component; `state` is `pending` / `ready` / `missing` (no bytes under the key) / `failed`. Never draw a 1280 picture on a small tile — or use `BCV.CardPicture`, which picks the tier and decodes before it swaps |
| `ctx.media.usePeaks(handle, { owner, durationSec?, allowInPageDecode?, priority? })` | a clip's PERSISTED waveform (640 buckets) | null while pending or deferred (draw a dotted line); `allowInPageDecode: true` only on a surface the user opened to inspect the clip — a card never decodes a whole file in the page |
| `ctx.nodeFacts.register({ id, types, subscribe, get })` | per-node facts for your node types on the canvas graph index (`facts.ext[id]`) — the sequence card's summary is one | `id` must start with your namespace (`BAD_MANIFEST` otherwise); `get` runs for every node of `types` on a structure change and for the ids `subscribe`'s callback names; only changed values wake their card; returns the disposer, and deactivate removes it |
| `ctx.storageBlobs(prefix)` | the shared blob store under `<id>:…` keys | a foreign prefix is `REJECTED` (core plugins keep legacy prefixes the host allow-lists — `prompts` → `promptimg:`) |
| `ctx.kernel.getRuns / getSnapshot` | read the kernel | — |
| `ctx.plugins.list()` | every plugin's status | — |

Everything registered through `ctx` is remembered; `deactivate` waits for a pending `activate`, runs your returned function first, then every disposer in reverse (each contained), cancels your still-active runs, and emits `plugin.deactivated`. A ctx you kept a reference to is refused afterwards (`NOT_AVAILABLE`) — a plugin cannot leak past its own teardown.

**Register in `activate`, never at module evaluation.** The pattern (see `google-flow-nodes/index.ts`): export *arm* functions that register and return disposers, call them inside `activate`, return the combined disposer as your Deactivate. Registrations made when the module loads cannot be undone by a disable — the plugin would keep working while Settings says it is off. When a plugin with node types deactivates, its nodes on open canvases render the **I20 placeholder** (the node shell's placeholder path — data, position, size and edges preserved byte for byte, ports from its stored edges, an Open Settings button); re-enabling restores the real cards. See [node-types.md](node-types.md).

## The three obligations (I13) — and what a throw does

1. **Terminal.** Lines carry your id; the Terminal's channel dropdown lists every plugin that has written one. A throw in `activate` marks you `failed`: `plugin.failed { pluginId, error }` is emitted, an error line lands under your channel, what you had registered so far is removed, and the NEXT plugin still activates. Settings → Plugins shows the error with its detail and a Copy button.
2. **Processes.** Every `ctx.runs.start` is a row in the Processes tab with Cancel (which cancels it immediately, whatever your executor does later); it reads "Queued" until you call `started()` or report progress, and a running run you never finish shows as stalled after two minutes.
3. **Docs.** `contributes.docs` names `docs/index.md`; the Docs Hub shows it while the plugin is enabled, and `scripts/sync-skills.mjs` mirrors in-repo plugin docs into `.claude/skills/` on every commit (the pre-commit hook runs it; `npm run check` fails on drift).

## The canonical error

```text
KernelError { code: "CONFIG_MISSING", message: 'WeatherGen needs "API key" to be set.',
              detail: "Set it in Settings → Plugins → WeatherGen → API key. The node cannot run without it. (setting: weather-gen.apiKey)" }
```

`ctx.settings.require("apiKey")` throws exactly this; thrown inside an executor it fails the run, is narrated under the plugin's channel, and the Processes row shows it.

## The core plugins

The command counts are the length of each manifest's `contributes.commands` array.

| Plugin (namespace) | Contributes | Note |
| --- | --- | --- |
| `processes` (`processes`) | global tab `processes` | no commands; runs, the queue, cancel, the Workers table |
| `prompts` (`prompts`) | global tab `prompts`, overlay `prompt-picker`, 4 commands (`prompts.sendImageToCanvas`, `prompts.pickForGenerator`, `prompts.openPicker`, `prompts.closePicker`) | picker state behind `prompts.openPicker`; images under the legacy `promptimg:` prefix; a document's master-prompt pick dispatches `docs.setMasterPromptText` |
| `settings` (`settings`) | global tab `settings` (icon-only), sections Plugins / Agent / Theme / Danger zone, 3 commands (`settings.factoryReset`, `settings.clearSecrets`, `settings.listPlugins`) | the manifest declares the Plugins, Theme and Danger zone sections; `activate` also registers Agent; every other card comes through the kernel service `registerSettingsSection` |
| `terminal` (`terminal`) | panel `terminal` in `shell-bottom`, 8 commands (`terminal.toggle`, `terminal.clear`, `terminal.setChannel`, `terminal.setLevel`, `terminal.setTopic`, `terminal.setQuery`, `terminal.resetFilters`, `terminal.read`) | the log SERVICE (`store.ts`) is module-evaluated and always on; only the drawer is the plugin |
| `docs-hub` (`docsHub`) | global tab `docs-hub`, 3 commands (`docsHub.search`, `docsHub.open`, `docsHub.reindex`), event `docsHub.indexed` | one search over the handbook + every enabled plugin's docs |
| `studio` (`studio`, version 2.0.0) | project tab `studio`, panel `canvas-timeline` in `canvas-bottom`, 79 commands (14 sequence and tab commands + 61 timeline commands from `timeline/commandNames.ts` + 4 layout commands), rebindable keys through `ctx.keys.register`, database `broll-studio` | THE REFERENCE PLUGIN: every KERNEL interaction via the public ctx (zero kernel singletons) — the pool via `ctx.media.pool()`, sequences, playback as one cancellable run; its app-layer exceptions are named in its docs |
| `library` (`library`) | global tab `library`, left-dock panel `library`, Inspector section `library-meta` (Details tab, media and audio cards), settings card `library-hygiene`, 8 commands (`library.list`, `library.get`, `library.addItemToCanvas`, `library.assignItemFrame`, `library.screenshotToCanvas`, `library.sendNodeToLibrary`, `library.setItemEdit`, `library.setItemMeta`), database `broll-library` | core reaches it only through the seam `src/state/libraryAccess.ts` (Documents, the rename mirror, the fullscreen viewer, the controller); its data model is protocol (`src/kernel/protocol/libraryTypes.ts`); the preview pane is MediaView |
| `google-flow-nodes` (`flow`) | 4 commands (`flow.uploadMedia`, `flow.downloadOptions`, `flow.downloadMedia`, `flow.pickDownload`), 4 settings (`baseUrl`, `projectId`, `concurrency`, `testMode` — dangerous), settings section `google-flow` (titled "Generation engine"), node types `flow.imageGen` / `flow.videoGen` armed through the gen-kit factory | the reference generation provider; nothing provider-specific exists outside its folder (I15) |
| `python-models` (`py`) | 11 commands (`py.addNode`, `py.setParams`, `py.insertAudioNode`, `py.setAudioProps`, `py.extractAudio`, `py.transcribeVideos`, `py.transcribe`, `py.getTranscript`, `py.transcriptSrt`, `py.exportSrt`, `py.info`), 2 settings (`model`, `separateVocals`), Inspector section `py-audio` (Adjust tab), data types `audio` / `sound` / `transcript`, node types `py.audio`, `py.transcribe` (with an executor), `py.transcript` | the local model nodes, run through the Python worker (see [workers.md](workers.md)) |
| `sequence-node` (`seq`) | 5 commands (`seq.create`, `seq.new`, `seq.addTo`, `seq.setCurrent`, `seq.pickVideos`), node type `seq.sequence`, data type `sequence`, Inspector preview `sequence-player`, rows in the card menu | a multi-track timeline as a CARD on the canvas; imports the Studio's stores on purpose (the document is the Studio's — one engine) |
| `knowledge` (`knowledge`) | global tab `knowledge` (icon `Knowledge`), 26 commands (records: `knowledge.list`, `knowledge.get`, `knowledge.stats`, `knowledge.import`, `knowledge.propose`, `knowledge.accept`, `knowledge.drop`, `knowledge.update`, `knowledge.rulesFor`, `knowledge.ruleKinds`; brands: `knowledge.brands`, `knowledge.brand`, `knowledge.setBrand`, `knowledge.addProduct`, `knowledge.addFact`, `knowledge.confirmFact`, `knowledge.productTruth`, `knowledge.accountsFor`, `knowledge.brandOfAccount`; the loop: `knowledge.proposeFrom`, `knowledge.noteFired`; conflicts: `knowledge.conflicts`, `knowledge.settle`; packs: `knowledge.exportPack`, `knowledge.importPack`, `knowledge.exportSkill`), database `broll-knowledge` v2 (`records`, `meta`, `brands`) | the one home for facts, rules and lessons; a proposal waits until a person accepts it; brand packs with product truth (a fact drives a check only when confirmed with evidence); rules that disagree are held back until a person settles them; a pack read in activates nothing; the shapes are in `src/kernel/protocol/harness.ts` |
| `verify` (`check`) | commands `check.*` (7) | four checks (start frame, length / size / black / frozen, no speech, the line's words), known examples and calibration; database `broll-verify`; event `check.verdict` |
| `production` (`plan`) | project tab `storyboard` (icon `Storyboard`), Inspector section `plan-chain` (Details tab, cards drawn from a plan), 41 commands (`plan.list`, `plan.get`, `plan.playbooks`, `plan.create`, `plan.archive`, `plan.importKit`, `plan.approve`, `plan.pick`, `plan.redo`, `plan.clearMark`, `plan.setTrust`, `plan.requestGate`, `plan.passGate`, `plan.confirmScript`, `plan.stage`, `plan.briefing`, `plan.propose`, `plan.validate`, `plan.patch`, `plan.generate`, `plan.runChecks`, `plan.cut`, `plan.buildCanvas`, `plan.showTake`, `plan.takeChain`, `plan.addNote`, `plan.answerNote`, `plan.closeNote`, `plan.notes`, `plan.setBrief`, `plan.brief`, `plan.addRefAd`, `plan.refAds`, `plan.setRefAd`, `plan.claim`, `plan.release`, `plan.claims`, `plan.repair`, `plan.markReferenceFaulty`, `plan.clearReferenceFault`, `plan.takesFromReference`), database `broll-production` v2 (plans, takes, marks, notes, briefs, refAds), events `plan.changed`, `plan.noteAdded`, `plan.noteChanged`, `plan.briefChanged`, the request-resume handler of `plan:` keys, the bundled playbooks `broll-voiceover` v1, `avatar-broll` v1 and v2, `animation` v1, `drama` v1 and `revision` v1 | the plan of record of each ad; a plan pins its playbook version by a frozen copy; its canvases are drawn from the plan and refuse structural commands |
| `fal-provider` (`fal`) | 3 settings (`enabled`, `accountLabel`, the secret `apiKey`), the provider `fal` (`neverActive`, armed only while `enabled`), 4 models priced in usd, no commands | a second generation provider on fal's official queue API; only a plan that names it uses it |
| `replay` (`replay`) | 3 settings (`sourcePath`, `creditsPerVideo`, `creditsPerImage`), the provider `replay` (`neverActive`, `simulated`), 3 commands (`replay.status`, `replay.newDemoPlan`, `replay.proposePlan`) | a generation provider that hands back the takes a past ad recorded, with simulated costs; only a plan that names it uses it — the existing provider stays the active one |

`src/plugins/gen-kit/` is a LIBRARY folder, not a registered plugin: the `gen.*` commands stay on the core bus and provider plugins register their node types through its factory. Documents and the Canvas are core slices, not plugins: `hostWiring.ts` registers their tabs with `pluginId: "core"` so the top bar renders every tab from one list.

## Installed plugins

A third-party plugin is a folder under `<appData>/plugins/<id>/`: `plugin.json` (this same manifest, as JSON — optionally with `author` and `description` for the consent screen), ONE self-contained ES-module `ui/bundle.js`, `docs/`, `assets/`. The loader (`src/kernel/plugins/installed.ts`, adapters injected by `src/plugins/installedWiring.ts`) validates with `parsePluginManifest`, registers with `trust: "trusted"`, `origin: "appData"`, and imports the bundle LAZILY from a blob: URL at first activation — no plugin code runs before the user consents, and a version change re-asks. Components come from `globalThis.BCV` (`{ apiVersion, React, h, Fragment, useMediaUrl, useNodeStatus, CardPicture, CardMedia, CardWave, cardMediaOf, cardMediaFrom }` — the host's own React; `useNodeStatus` is one card's status view, read per node; the `Card*` components are the card media layer — a stored picture at its tier, the clip on hover over it, a persisted waveform — described by `cardMediaOf(node)` or `cardMediaFrom(facts)`; off the canvas pass `zoomAware: false`, an `owner` of your own and a controlled `hovered`). Enable / disable / reload / install / uninstall / consent are the `plugins.*` commands (UI-only, except `plugins.list`). The walkthrough: [plugin-author-quickstart.md](plugin-author-quickstart.md); the working example: `examples/plugins/storm-theme/`.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every plugin gets ONE `PluginContext` and nothing else; every registration made through it is tracked and undone on deactivate, and a retained ctx is refused (`NOT_AVAILABLE`) afterwards | An author cannot leak a command, a listener or a tab; "off" means gone | Trusting authors to clean up |
| The three citizenship obligations (Terminal, Processes, Docs) are wired inside the ctx | An author cannot forget them; every line, run and page carries the plugin's id | A checklist in the docs |
| Registrations live in `activate()` through arm functions that return disposers, never at module evaluation | A module-evaluated registration survives a disable: the provider once lost its Settings section while Run still hit the wire | Module-eval registration with a "disabled" check inside the client |
| The manifest declares, `activate` registers | JSON cannot carry a React component; the declaration keeps Settings → Plugins honest and IS the consent screen's list | Acting on the declaration alone |
| `trust` and `origin` are stamped by the host, never read from the manifest | A manifest cannot claim to be trusted | A trust field |
| Commands and events are namespaced under the plugin's `namespace`; a foreign namespace throws | Ownership is visible in every name; two plugins cannot clobber each other | Free names |
| A throw in `activate` marks the plugin `failed`, removes what it registered, and boot continues with the next plugin | One broken plugin must never take the app down | Halting boot |
| A secret-looking event payload throws `BAD_PAYLOAD` | A secret must never ride the hub (C30) | Trusting emitters |
| The run lifecycle is the kernel's: cancel is immediate, a late `done` / `fail` is ignored, deactivation cancels the plugin's runs | The Processes tab must tell the truth whatever an executor does | Letting the plugin own its RunRecord |
| Settings specs are registered when the plugin registers, before activation | Settings can show a disabled plugin's form, so it can be configured before it runs | Registering specs in `activate` |
| The kernel host imports no React, Tauri, zustand or slice; components cross the boundary as opaque values | Vitest runs the host in Node; tests drive it with fakes | A host that renders |
| Node-menu rows and Inspector previews are registries (`ctx.nodeMenus`, `ctx.inspector.registerPreview`) | A contribution, never a type literal in the canvas menus / the Inspector | `hasCommand` checks in core for every plugin |
| The React Flow node-type table subscribes to the kernel registry (`onNodeTypesChanged`) | A provider armed from `activate()` after the canvas built its table rendered placeholders while Settings said "active" | Relying on the host's ctx path to invalidate |
| Core plugins can be switched off from Settings → Plugins; the choice persists in `kernel.disabledCorePlugins` and is applied BEFORE activation; the Settings plugin is essential | The disable → placeholder → re-enable path needs a UI door; a switched-off plugin must never run a session; without Settings nothing could be switched back on | Only the code-level `DISABLED_CORE_PLUGINS` set |
| The projects store is injected (`ctx.project`); plugin runs are stamped with the open project in `hostWiring` | The kernel host may not read a store; run history scopes per project | The host importing the projects store |
| `ctx.databases.open` accepts only `broll-<id>` or `broll-<id>-…`; the database joins the factory reset and closes on deactivate | One plugin never opens another's data; a reset must find every database | Free database names |
| `ctx.storageBlobs(prefix)` is namespaced; core plugins keep an allow-listed legacy prefix (`prompts` → `promptimg:`) | Users' existing data stays where it is; a foreign prefix is refused | Renaming stored keys |
| The Terminal's log service is module-evaluated; only the drawer is the plugin | A switched-off panel must never silence the log | A log service inside the plugin |
| The Library is a plugin behind a core-owned seam (`src/state/libraryAccess.ts`) with an empty default store | Core slices that genuinely need the Library degrade to nothing when it is off instead of throwing; nothing in core imports the plugin | Commands for every read; dynamic imports |
| The Library's types are protocol (`src/kernel/protocol/libraryTypes.ts`) | Core's seam and Documents need the item shape without importing the plugin | Duplicating the shape |
| `library.*` keep their names as plugin commands | Saved recipes and agents already know them | Renaming to `libraryPlugin.*` |
| `gen-kit` is a library folder, not a plugin | The `gen.*` commands stay on the core bus with their names and count; the node types register through the provider plugin | Moving `gen.*` into a plugin |
| The `sequence-node` plugin imports the Studio's stores on purpose | The sequence card's document IS a Studio timeline — one engine, never two | A second timeline engine |
| Key actions are a contribution point (`ctx.keys.register`), namespaced like commands | A plugin's keys must be rebindable in Settings → Shortcuts and must leave with it | Editing the core keymap by hand |
| A plugin's keys are key SURFACES, rows and modals through `ctx.surfaces` — never a keydown listener | One key owner per event: the router picks the owner from where the user is, so a plugin table never eats a key another panel owns, and it leaves with the plugin | Each plugin installing its own capture-phase listener (the Studio strip once ate the canvas's Space and fired Backspace twice) |
| Installed plugins are `trusted` behind a per-version consent screen; the bundle is imported lazily at first activation | No plugin code runs before the user says yes, and a new version asks again | Sandboxing (not available to a webview plugin) |

## Where things are enforced

- `tests/pluginHost.test.ts` — the host and every ctx member; `tests/pluginPrompts.test.ts`, `tests/pluginSettings.test.ts`, `tests/pluginTerminal.test.ts` — the converted core plugins; `tests/tabsRegistry.test.ts` — tabs and the literal audit; `tests/corePluginSwitch.test.ts` — the Settings switch.
- `tests/kernelImports.test.ts` — `src/kernel/plugins/` imports no React/Tauri/zustand/slice (`plugins` is itself a slice the kernel may not import).
- `tests/commandGate.test.ts` — a plugin's `.tsx` dispatches commands, never calls a doorway.
- `tests/library.plugin.test.ts` — nothing in `src/` outside `src/plugins/library/` imports the Library (the plugin registry excepted).
- `tests/pluginLoader.test.ts` — installed plugins: discovery, consent, enable/disable, zip guards, uninstall.
