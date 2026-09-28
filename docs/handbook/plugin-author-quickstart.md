---
name: bcv-handbook-plugin-author-quickstart
description: Builds a third-party B-Roll Canvas plugin from zero — the three-file Storm theme walkthrough, the single-bundle rule and how to bundle multi-file sources, globalThis.BCV for React components, docs-as-skills frontmatter, versioning and re-consent, hot reload; use when writing an installed plugin outside the repo.
---

# Plugin author quickstart

## Purpose

This page gets you from nothing to a working plugin that a user can install into B-Roll Canvas without touching the app's source. A plugin is a folder with a manifest (`plugin.json`), ONE JavaScript bundle (`ui/bundle.js`) whose exported `activate(ctx)` registers what the plugin adds, and a docs page (`docs/index.md`).

The goal is that an author needs no build of the app, no npm package and no knowledge of the app's internals beyond the one `ctx` object — and that the rules the loader enforces are few and stated up front, so a failed load always names the fix.

We achieve it with the same plugin host every core plugin uses: your bundle is imported after the user consents, `activate(ctx)` gets the same `PluginContext` the Studio gets, and everything you register through it is removed when the user switches you off. React components come from the host's own React instance through `globalThis.BCV`, so a plugin tab uses no npm at all.

Below is a complete, working plugin in three files, then the rules, then how a tab and its docs work, then the fast edit-reload loop.

## The smallest real plugin — Storm

`plugin.json` (the folder must be named `storm-theme`, exactly the `id`):

```json
{
  "id": "storm-theme",
  "namespace": "stormTheme",
  "name": "Storm theme",
  "author": "You",
  "description": "A deep-blue recolour of the whole app.",
  "version": "1.0.0",
  "apiVersion": 1,
  "contributes": {
    "themes": [{ "id": "storm", "name": "Storm (deep blue)" }],
    "docs": { "entry": "docs/index.md", "title": "Storm theme" }
  }
}
```

`ui/bundle.js`:

```js
export function activate(ctx) {
  ctx.themes.register({
    id: "storm",
    name: "Storm (deep blue)",
    tokens: { "--bg": "#0b1020", "--panel": "#121a33", "--accent": "#5b8cff" },
  });
  ctx.log.info("Storm ready — pick it in Settings → Theme");
}
```

`docs/index.md` — frontmatter with `name: bcv-plugin-storm-theme` and a third-person `description`, then plain Markdown (see "Docs-as-skills" below).

Install the folder via Settings → Plugins → **Install plugin…**, click **Enable** on the consent screen, pick Storm in Settings → Theme. The whole app recolours. The full copy (with a complete token map) lives in the repo at `examples/plugins/storm-theme/`, and `examples/plugins/storm-theme.zip` is the same plugin packed for **Install .zip…**.

## The rules the loader enforces

- **Folder name = manifest `id`** (kebab-case). `namespace` is camelCase and prefixes every command and event you register; every command you declare in `contributes.commands` must start with it.
- **`plugin.json` is validated hard** (zod, `strictObject`): a typo'd key or a bad field is refused with a detail that names every problem. `version` is semver and `apiVersion` must be `1`. `contributes` must declare what you register — the consent screen shows exactly that list.
- **`ui/bundle.js` is ONE self-contained ES module.** The loader reads the file and imports it from a blob: URL, so a relative `import "./nodes/x.js"` has nothing to resolve against, and a bare `import "react"` has no package registry. Write multiple source files if you like — then bundle:

  ```bash
  npx esbuild src/main.js --bundle --format=esm --outfile=ui/bundle.js
  ```

- **Your code runs only after consent.** Discovery reads `plugin.json` (data), never the bundle; the import happens at first activation. A version bump re-asks consent, and so does new bundle bytes under the same version.
- **Export `activate`.** A bundle without an `activate` function fails activation with a message that says so. Everything you add goes through the `ctx` it receives.
- **Clean up in deactivate.** Return a function from `activate` (or `export function deactivate()`) and clear your timers there. Everything registered through the ctx — tabs, commands, listeners, themes, node types, key actions, databases — is removed by the host automatically (the citizenship contract), and a ctx kept after deactivation is refused (`NOT_AVAILABLE`).

## React components without npm

The host exposes its own React instance (components must use the SAME React the app mounted — hooks break otherwise):

```js
export function activate(ctx) {
  const { h } = globalThis.BCV; // { apiVersion, React, h: createElement, Fragment, useMediaUrl, useNodeStatus, CardPicture, CardMedia, CardWave, cardMediaOf, cardMediaFrom }
  const HelloTab = () => h("div", { style: { padding: 16 } }, "Hello from a plugin tab");
  ctx.tabs.add({ id: "hello", title: "Hello", order: 35, scope: "global", component: HelloTab });
}
```

Declare the tab in `contributes.tabs` too — the manifest is the promise, `activate` keeps it. `icon` is a lucide icon NAME from the host's set (e.g. `Puzzle`). `BCV.useMediaUrl(handle)` is the app's media URL hook (the same function `ctx.media.useUrl` hands core plugins), so a tab can show a clip's picture through the media plane without touching bytes. `BCV.useNodeStatus(nodeId, lastRun?)` is one card's status view (its live run from the kernel registry, else its `lastRun`), re-rendering only when that card's run changes. To show a picture, use the card media layer instead of an `<img>` of your own: `BCV.CardPicture` draws a stored picture at the tier its box needs (the 480 px thumbnail on a tile, the 1280 only when drawn large), decoded before it shows, over a colour; `BCV.CardMedia` adds the clip on hover over the kept picture, or draws a sound's persisted waveform (`BCV.CardWave`); describe what they show with `BCV.cardMediaOf(node)` for a canvas node or `BCV.cardMediaFrom({ kind, handle, posterKey, … })` for anything else, and off the canvas pass `zoomAware: false`, an `owner` of your own and a controlled `hovered`. The hooks behind them are `ctx.media.usePicture` / `usePeaks`. The `BCV` object is frozen — a plugin cannot swap the host's React from under the app.

## What ctx offers

Everything a plugin may do goes through the one `ctx` object: `commands.register/dispatch/has`, `events.on/emit` (your namespace only), `runs.start` (every unit of work gets a cancellable run in Processes — it begins QUEUED: call `run.started()` when the work really begins, or report progress; with `{ nodeId }` it is that card's live status and a second run on the card is `BUSY`), `tabs.add`, `panels.add`, `ui.overlay/toast/dialog/prompt/confirm`, `nodeMenus.add`, `nodeTypes.register` (with an executor `gen.run` calls, and optional `{ lane, verb }` for its runs — a worker-riding executor waits in `worker:<workerId>`; the executor may return `{ note?, resultNodeId?, patch?, value? }` and the host records the card's outcome, `lastRun`, on the canvas the run started on — never write status into node data yourself), `dataTypes.register`, `themes.register`, `settings.get/set/require/onChange` (declared in the manifest; secrets go to the OS keychain), `settingsSections.add`, `inspectorSections.add` / `inspector.registerSection` / `inspector.registerPreview`, `sidebarPanels.add` / `sidebar.registerPanel`, `keys.register`, `surfaces.register/addBindings/pushModal/activate` (your keys and modals — never a keydown listener), `project.current/onChange`, `databases.open` (a database named `broll-<your-id>`), `media` (read-only handles + `useUrl` + the scheduler's `usePicture` / `usePeaks`), `nodeFacts.register` (per-node facts for your node types, namespaced), `storageBlobs` (namespaced), `kernel.getRuns/getSnapshot`, `plugins.list`. Member-by-member: [plugins.md](plugins.md); settings: [settings.md](settings.md); themes and every token: [theming.md](theming.md); node types and ports: [node-types.md](node-types.md); Inspector sections: [inspector.md](inspector.md); left-dock panels: [sidebar-and-dock.md](sidebar-and-dock.md).

## Docs-as-skills

`docs/index.md` starts with:

```markdown
---
name: bcv-plugin-<your-id>
description: Explains what <Name> contributes and how to extend it; use when …
---
```

Third-person, trigger-quality description — the same file is the plugin's page in the Docs Hub (shown while the plugin is enabled and its current version is consented), and the format is the Agent Skills portable core, so the folder doubles as a Claude Code skill unchanged. Extra pages go under `docs/references/`; every `.md` under `docs/` is indexed. Name every command you register in backticks, and keep a `## Purpose` section and a `## Decisions` table like every page in this handbook.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| A plugin is three files: `plugin.json`, `ui/bundle.js`, `docs/index.md` | The smallest thing that is honest about what it adds, runs, and explains itself | A packaging format with its own tooling |
| The bundle is ONE self-contained ES module imported from a blob: URL | A blob URL is same-origin everywhere and has no module resolution, so there is nothing for a relative or bare import to resolve against; authors bundle with any tool | A module loader with a package registry inside the app |
| React comes from `globalThis.BCV`, frozen | Hooks work only with the React instance the host mounted; a plugin must not swap it | Bundling React into every plugin |
| `contributes` declares what `activate` registers | JSON cannot carry a component; the declaration is what the consent screen shows and what Settings counts | Declaring nothing and trusting the code |
| A version bump — or new bundle bytes under the same version — re-asks consent | The user's yes covers the code they read about, not the next code | Consent once per id |
| Hot reload imports a FRESH module and never unloads the old one | ES modules cannot be unloaded; a new blob URL each time needs no cache busting, and the old instance simply goes unreferenced | Cache-busting query strings; a full app restart |
| Timers and subscriptions outside the ctx belong in `deactivate` | Nothing else can stop code the host does not know about | Hoping the old module goes quiet |
| Docs use Agent-Skills frontmatter | One file serves the Docs Hub, the search index and an AI assistant's skill folder | A separate docs format |
| Core plugins in the repo start from `node scripts/scaffold.mjs <id> "<Name>"` | The skeleton carries the manifest, the entry, the docs page and a test in the right shape | Copying a neighbour by hand |

## The fast loop

Edit `ui/bundle.js` → Settings → Plugins → **Reload** (`plugins.reload`). The host deactivates the old module, re-reads the folder, imports a fresh copy (a new blob URL every time — no cache to bust) and activates it if it is enabled and consented. The old instance cannot be unloaded (ES modules never are); it just goes unreferenced — which is why timers belong in `deactivate`. Your log lines appear in the Terminal under your plugin id's channel; your errors land on your card in Settings → Plugins with their detail and a Copy button.
