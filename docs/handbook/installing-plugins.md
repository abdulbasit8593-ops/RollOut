---
name: bcv-handbook-installing-plugins
description: How to install, consent to, enable, disable, reload and uninstall a B-Roll Canvas plugin — where plugins live on disk, what the consent screen means (an installed plugin is arbitrary code), the zip and folder limits, what uninstall deletes and the secrets question, plus troubleshooting a plugin that did not load; use when managing installed plugins or explaining the consent flow.
---

# Installing plugins

## Purpose

An **installed plugin** is a plugin that is NOT compiled into the app: a folder the app finds on disk at boot and loads through the same plugin host every core plugin uses. Installing exists so that a third party — or you — can add a tab, a theme, a node type or a command to B-Roll Canvas **without editing the app's source** and without a new build.

The goal is that nothing of a plugin runs until you have read what it is and said yes; that a plugin you switch off is gone completely; and that a broken folder never stops the app or the other plugins. An installed plugin is *arbitrary code* with the app's full power, so the consent screen is the one honest gate, and it is asked again for every new version.

We achieve it with a loader (`src/kernel/plugins/installed.ts`) that reads only `plugin.json` (plain data) at discovery, validates it, and registers the plugin DISABLED until the consent for that exact version is stored. The plugin's code — ONE self-contained JavaScript file, `ui/bundle.js` — is imported lazily the first time the plugin activates, never before. Every per-folder failure is contained: the folder is listed as **broken** with its problem, one error line lands in the Terminal, and the next folder still loads.

Installing, consenting, enabling, disabling, reloading and uninstalling are all commands (`plugins.*`), but only the Settings tab may dispatch them — an agent can list plugins (`plugins.list`), never enable one.

## Words first

- **Installed plugin** — a plugin that is NOT compiled into the app: a folder the app finds at boot. Core plugins (Processes, Prompts, Settings, Terminal, Docs Hub, Studio, Library, Google Flow, Python models, Sequence node) ship inside the app instead.
- **App data directory** — the folder Windows gives the app for its own files: `%APPDATA%\com.tavio.brollcanvas` (the identifier in `tauri.conf.json`). Plugins live in its `plugins\` subfolder.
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
2. **Settings → Plugins → Install .zip…** — pick a `.zip`. One wrapper folder inside the zip is fine. Unsafe zips are refused before anything is written: entries with `..` or absolute paths or a drive letter (a trick called *zip-slip* that would write outside the plugins folder), more than 2000 files, files over 20 MB, or 50 MB in total. A picked folder has the same caps.
3. **By hand** — copy the folder into `plugins\` yourself and restart the app (or press **Reload** on the card if an older copy was already listed).

The source manifest is validated before a single file is written; a package without `plugin.json` or `ui/bundle.js` is refused. Installing the same id again is refused (`ALREADY_INSTALLED`) unless you confirm **Replace** — that is how upgrades work. A changed version goes through consent again; so does a replace that keeps the version number but changes the bundle's bytes — the old yes never covers new code.

## The consent screen

A newly installed plugin appears with a **needs consent** badge and the screen opens by itself. It shows the name, version and author, and lists EXACTLY what the manifest declares: tabs, node types, themes, settings (secrets marked), commands, docs. Then the warning, which is the honest truth:

> An installed plugin is arbitrary code. Once enabled it runs inside B-Roll Canvas with the same power as the app itself: it can read and write any file on this computer, reach the network, and use every command. Enable only plugins from authors you trust.

- **Enable** — the plugin activates now and stays enabled across restarts (`plugins.consent { accept: true }` stores `consentedVersion`).
- **Not now** — it stays listed but inert (nothing of it runs), and you are not asked again for this version. **Review again…** on its card reopens the screen if you change your mind. Clicking outside or Escape just closes the screen without recording a decline.
- A **new version** of the plugin asks again — it may request new contributions. Its docs page leaves the Docs Hub until the new version is consented.

## Enable, disable, reload

The **Enable / Disable** button on the plugin's card switches it on and off (`plugins.enable` / `plugins.disable`); the choice persists in the kernel database's `plugins` store. Enabling a version that was never consented is refused — the consent screen comes first. Off means gone: its tabs, commands, themes and settings form disappear immediately (an active theme falls back to the default), and its node types on open canvases become data-preserving placeholders (I20). **Reload** (`plugins.reload`) deactivates, re-reads the folder and imports a fresh copy of the bundle — the author's fast loop while developing (see [plugin-author-quickstart.md](plugin-author-quickstart.md)).

## Uninstall

**Uninstall…** names what goes — the folder on disk and the plugin's stored settings — then asks two questions: whether to also forget its **secrets** (API keys; keep them if you plan to reinstall), and to type the plugin id (deleting is not undoable). `plugins.uninstall` clears the settings first (secrets only when asked), unregisters the plugin (its theme restores the default, its settings form vanishes), then deletes the folder — `fs:allow-remove` is granted scoped to `$APPDATA/plugins/*` and `$APPDATA/plugins/**` only. If deletion fails, the plugin is tombstoned instead and the Terminal names the folder to delete by hand. A fresh install of the same id later revives a tombstoned id with a clean slate. If the remembered theme belonged to the uninstalled plugin, the setting is rewritten to `default` so the next boot does not look for it.

## Troubleshooting

A folder that did not load shows a **broken** card with the exact problem, and one error line in the Terminal under the plugin's channel:

| You see | It means | Fix |
| --- | --- | --- |
| `BAD_MANIFEST` … has no plugin.json | the folder holds no manifest | add `plugin.json` at the folder's root |
| `BAD_MANIFEST` … not valid JSON / names a field | `plugin.json` is malformed; the detail lists every bad field | fix the manifest, press **Reload** |
| `BAD_MANIFEST` … must be named after its id | the folder name and the manifest `id` differ | rename the folder |
| `NOT_FOUND` … has no ui/bundle.js | the bundle is missing | build it (one self-contained file) |
| status **failed** on the card | the bundle imported but `activate` threw or is not exported, or the import itself failed — the error + detail are on the card with a Copy button | fix the bundle, **Reload** |

In the browser build (`npm run dev` in Chrome) the card says "Installed plugins need the desktop app — the browser has no file system" (I1); `plugins.list` answers `available: false` there.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Discovery reads only `plugin.json`; the bundle is imported lazily at first activation | A module's top-level code runs at import, so nothing of a plugin executes before consent | Importing every bundle at boot |
| Consent is per VERSION, stored as `consentedVersion`; a decline is stored as `declinedVersion` | A new version may request new powers; a declined version is not nagged about | One consent per plugin id |
| A same-version replace with different bundle bytes re-asks consent | The old yes covers the old code only | Trusting the version number |
| Every installed plugin is `trusted` (the full ctx) behind the consent screen, which says it is arbitrary code | A webview plugin cannot be sandboxed; honesty is the gate | A capability system the platform cannot enforce |
| The destination folder is named by the manifest id, never by the source folder | Storage keys and the Terminal channel use the id; a mismatch is refused at load | Keeping the source folder's name |
| Zip-slip guards and size caps (20 MB per file, 50 MB total, 2000 entries) run before anything is written | A plugin package is code plus a few assets, not a media library; a `..` entry must never write outside the plugins folder | Trusting the archive |
| Every per-folder failure is contained: a `broken` row plus one Terminal line | One bad folder must never stop discovery or the other plugins (C29) | Throwing out of discovery |
| The `plugins.*` commands are UI-only except `plugins.list` | Enabling arbitrary code is a human decision; an agent may look, never switch | Agent-visible enable / install |
| Uninstall clears the settings BEFORE unregistering, and forgets secrets only when asked | The secret keys are enumerated from the specs the host forgets at unregister; a reinstall usually wants its API key back | Always deleting secrets |
| `fs:allow-remove` is granted scoped to the plugins folder only; a failed delete tombstones | The one widening of the capability file stays inside `$APPDATA/plugins`; a plugin must never load again after uninstall even if its folder stays | Wide remove rights; refusing to uninstall |
| The plugins folder is under `%APPDATA%` (Roaming) | Small folders; a roaming profile carrying the user's plugins is a feature | Local app data |
| Bundles are imported from a blob: URL | Same-origin on the dev origin, the release origin (`tauri.localhost`) and the plain browser; a fresh URL per import is what hot reload needs | The asset protocol; a file URL |
| A plugin's docs appear in the Docs Hub only while it is enabled AND its current version is consented (`docsEligible`) | An upgrade awaiting re-consent must not show pages for code that is not running | Indexing every installed folder |

## Where things are enforced

`tests/pluginLoader.test.ts` (discovery containment, consent persistence, enable/disable round-trip, zip-slip guards, uninstall/tombstone, the storm-theme fixture end-to-end). The example to try: `examples/plugins/storm-theme/` in the repo (also packed as `examples/plugins/storm-theme.zip`).
