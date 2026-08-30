---
name: bcv-handbook-plugin-author-quickstart
description: Builds a third-party B-Roll Canvas plugin from zero — the three-file Storm theme walkthrough, the single-bundle rule and how to bundle multi-file sources, globalThis.BCV for React components, docs-as-skills frontmatter, versioning and re-consent, hot reload; use when writing an installed plugin outside the repo.
---

# Plugin author quickstart (Phase 8)

**In one sentence:** a plugin is a folder with a manifest (`plugin.json`), ONE JavaScript bundle (`ui/bundle.js`) whose exported `activate(ctx)` registers contributions, and a docs page — below is a complete, working plugin in three files.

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

Install the folder via Settings → Plugins → **Install plugin…**, click **Enable** on the consent screen, pick Storm in Settings → Theme. The whole app recolours. The full copy lives in the repo at `examples/plugins/storm-theme/`.

## The rules the loader enforces

- **Folder name = manifest `id`** (kebab-case). `namespace` is camelCase and prefixes every command and event you register.
- **`plugin.json` is validated hard** (zod, `strictObject`): a typo'd key or a bad field is refused with a detail that names every problem. `contributes` must declare what you register — the consent screen shows exactly that list.
- **`ui/bundle.js` is ONE self-contained ES module.** The loader reads the file and imports it from a blob: URL, so a relative `import "./nodes/x.js"` has nothing to resolve against, and a bare `import "react"` has no package registry. Write multiple source files if you like — then bundle:

  ```bash
  npx esbuild src/main.js --bundle --format=esm --outfile=ui/bundle.js
  ```

- **Your code runs only after consent.** Discovery reads `plugin.json` (data), never the bundle; the import happens at first activation. A version bump re-asks consent.
- **Clean up in deactivate.** Return a function from `activate` (or `export function deactivate()`) and clear your timers there. Everything registered through the ctx — tabs, commands, listeners, themes, node types — is removed by the host automatically (the citizenship contract), and a ctx kept after deactivation is refused.

## React components without npm

The host exposes its own React instance (components must use the SAME React the app mounted — hooks break otherwise):

```js
export function activate(ctx) {
  const { h } = globalThis.BCV; // { apiVersion, React, h: createElement, Fragment }
  const HelloTab = () => h("div", { style: { padding: 16 } }, "Hello from a plugin tab");
  ctx.tabs.add({ id: "hello", title: "Hello", order: 35, scope: "global", component: HelloTab });
}
```

Declare the tab in `contributes.tabs` too — the manifest is the promise, `activate` keeps it. `icon` is a lucide icon NAME from the host's set (e.g. `Puzzle`).

## What ctx offers

Everything a plugin may do goes through the one `ctx` object: `commands.register/dispatch`, `events.on/emit` (your namespace only), `runs.start` (every unit of work gets a cancellable run in Processes), `tabs/panels/ui.overlay`, `nodeTypes.register` (with an executor `gen.run` calls), `dataTypes`, `themes`, `settings` (declared in the manifest; secrets go to the OS keychain), `settingsSections`, `media` (read-only handles), `storageBlobs` (namespaced), `plugins.list`. Member-by-member: `plugins.md`; settings: `settings.md`; themes and every token: `theming.md`; node types and ports: `node-types.md`.

## Docs-as-skills

`docs/index.md` starts with:

```markdown
---
name: bcv-plugin-<your-id>
description: Explains what <Name> contributes and how to extend it; use when …
---
```

Third-person, trigger-quality description — the same file is the plugin's page in the Docs Hub (shown while the plugin is enabled), and the format is the Agent Skills portable core, so the folder doubles as a Claude Code skill unchanged. Extra pages go under `docs/references/`.

## The fast loop

Edit `ui/bundle.js` → Settings → Plugins → **Reload**. The host deactivates the old module, imports a fresh copy (a new blob URL every time — no cache to bust) and activates it. The old instance cannot be unloaded (ES modules never are); it just goes unreferenced — which is why timers belong in `deactivate`. Your log lines appear in the Terminal under your plugin id's channel; your errors land on your card in Settings → Plugins with their detail.
