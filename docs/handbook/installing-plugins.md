---
name: bcv-handbook-installing-plugins
description: How to install, consent to, enable, disable, reload and uninstall a B-Roll Canvas plugin — where plugins live on disk, what the consent screen means (an installed plugin is arbitrary code), what uninstall deletes and the secrets question, plus troubleshooting a plugin that did not load; use when managing installed plugins or explaining the consent flow.
---

# Installing plugins (Phase 8)

**In one sentence:** pick a plugin folder (or a .zip) in Settings → Plugins, read its consent screen, click **Enable** — its tabs, themes, node types and commands appear with zero source edits; **Disable** or **Uninstall** takes them away again.

## Words first

- **Installed plugin** — a plugin that is NOT compiled into the app: a folder the app finds at boot. Core plugins (Processes, Prompts, Settings, Terminal, Docs Hub) ship inside the app instead.
- **App data directory** — the folder Windows gives the app for its own files: `%APPDATA%\com.tavio.brollcanvas`. Plugins live in its `plugins\` subfolder.
- **Bundle** — the plugin's code: ONE self-contained JavaScript file, `ui/bundle.js`. *Self-contained* means no `import` statements pointing at other files — the author bundles everything into that one file.
- **Consent** — your explicit yes on the consent screen. Until you give it, the plugin's code has never run, not even once: the loader reads only `plugin.json` (plain data) before that.
- **Tombstone** — the fallback when the folder could not be deleted at uninstall: the plugin is remembered as "gone" and never loads again, but its folder stays until you delete it by hand.

## The folder layout

```text
%APPDATA%\com.tavio.brollcanvas\plugins\
  storm-theme\              ← the folder name MUST equal the manifest id
    plugin.json             ← the manifest (id, name, author, version, what it contributes)
    ui\bundle.js            ← the ONE self-contained bundle
    docs\index.md           ← its page in the Docs Hub (optional but expected)
    assets\…                ← anything else the plugin ships (optional)
```

## Installing

Three ways, same result:

1. **Settings → Plugins → Install plugin…** — pick the plugin's folder. The app copies it under the app data directory, into a folder named by the manifest's `id` (the source folder's name does not matter here).
2. **Settings → Plugins → Install .zip…** — pick a `.zip`. One wrapper folder inside the zip is fine. Unsafe zips are refused before anything is written: entries with `..` or absolute paths (a trick called *zip-slip* that would write outside the plugins folder), more than 2000 files, files over 20 MB, or 50 MB in total.
3. **By hand** — copy the folder into `plugins\` yourself and restart the app (or press **Reload** on the card if an older copy was already listed).

Installing the same id again is refused unless you confirm **Replace** — that is how upgrades work, and a changed version goes through consent again.

## The consent screen

A newly installed plugin appears with a **needs consent** badge and the screen opens by itself. It shows the name, version and author, and lists EXACTLY what the manifest declares: tabs, node types, themes, settings (secrets marked), commands, docs. Then the warning, which is the honest truth:

> An installed plugin is arbitrary code. Once enabled it runs inside B-Roll Canvas with the same power as the app itself: it can read and write any file on this computer, reach the network, and use every command. Enable only plugins from authors you trust.

- **Enable** — the plugin activates now and stays enabled across restarts.
- **Not now** — it stays listed but inert (nothing of it runs), and you are not asked again for this version. **Review again…** on its card reopens the screen if you change your mind.
- A **new version** of the plugin asks again — it may request new contributions.

## Enable, disable, reload

The toggle on the plugin's card switches it on and off; the choice persists. Off means gone: its tabs, commands, themes and settings form disappear immediately (an active theme falls back to the default). **Reload** deactivates, re-reads the folder and imports a fresh copy of the bundle — the author's fast loop while developing (see the quickstart).

## Uninstall

**Uninstall…** names what goes — the folder on disk and the plugin's stored settings — then asks two questions: whether to also forget its **secrets** (API keys; keep them if you plan to reinstall), and to type the plugin id (deleting is not undoable). The folder is deleted (`fs:allow-remove` is granted scoped to the plugins folder only). If deletion fails, the plugin is tombstoned instead and the Terminal names the folder to delete by hand.

## Troubleshooting

A folder that did not load shows a **broken** card with the exact problem, and one error line in the Terminal under the plugin's channel:

| You see | It means | Fix |
| --- | --- | --- |
| `BAD_MANIFEST` … not valid JSON / names a field | `plugin.json` is malformed; the detail lists every bad field | fix the manifest, press **Reload** |
| `BAD_MANIFEST` … must be named after its id | the folder name and the manifest `id` differ | rename the folder |
| `NOT_FOUND` … has no ui/bundle.js | the bundle is missing | build it (one self-contained file) |
| status **failed** on the card | the bundle imported but `activate` threw (or was missing) — the error + detail are on the card with a Copy button | fix the bundle, **Reload** |

In the browser build (`npm run dev` in Chrome) the card says "Installed plugins need the desktop app" — there is no file system there (I1).

## Where things are enforced

`tests/pluginLoader.test.ts` (discovery containment, consent persistence, enable/disable round-trip, zip-slip guards, uninstall/tombstone, the storm-theme fixture end-to-end). The example to try: `examples/plugins/storm-theme/` in the repo.
