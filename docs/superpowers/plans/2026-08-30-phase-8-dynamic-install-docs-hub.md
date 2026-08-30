# Phase 8 — Dynamic install + the Docs Hub + docs-as-skills — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user installs a plugin folder (or `.zip`) without opening the source, consents to it once, and the whole app recolours / gains a tab — and every doc the app ships (kernel handbook + every enabled plugin's `docs/`) is readable and searchable in one Docs Hub tab, with the in-repo plugin docs mirrored into `.claude/skills/` automatically.

**Architecture:** Three new pieces on top of the Phase 7 host. (1) An **installed-plugins service** in the kernel (`src/kernel/plugins/installed.ts`) that discovers `<appData>/plugins/<id>/`, validates `plugin.json` with `parsePluginManifest`, imports `ui/bundle.js` through an injected importer, keeps `{ enabled, consentedVersion }` in a new `broll-kernel.plugins` store, and drives the host (`register` / `setEnabled` / `unregister`). The Tauri file system and the blob-URL `import()` are app-layer adapters (`src/plugins/installed/`). (2) A **Docs Hub core plugin** (`src/plugins/docs-hub/`) over a pure kernel index (`src/kernel/docs/docsIndex.ts`): frontmatter + headings + search; rendering walks `marked`'s token tree into React elements (no `innerHTML`). (3) **`scripts/sync-skills.mjs`** mirrors `src/plugins/*/docs/` into `.claude/skills/bcv-plugin-<id>/` and is wired into `npm run check` (`--check`) and the pre-commit hook (write + stage).

**Tech Stack:** TypeScript 5.9, React 19, zustand 5, zod 4, vitest 4 (Node, `fake-indexeddb`), Tauri 2 (`@tauri-apps/plugin-fs` 2.5.1, `@tauri-apps/api/path`), `fflate` 0.8.3 (already a dependency — used for `.zip`), `marked` (NEW — named by the spec, Q2), lucide-react.

**Spec:** `docs/BCV_PLATFORM_PROMPT.md` §"Phase 8" (lines 1246–1324) + `docs/BCV_PREFLIGHT.md` §B8 (lines 206–221). Read-first done: chapter 03 §4.3 (asset protocol), §5.1–5.2 (main.rs, tauri.conf), §7.4 (security in plain words); chapter 02 §3, §5.9, §5.11, §5.12.

---

## 0. Harvest corrections (what the code says today, 2026-08-30, at `adbd014`)

| Spec / pre-flight claim | Code | Consequence for this plan |
| --- | --- | --- |
| "dynamic `import()` from the asset origin has never run — spike it on both origins" | True: no `/* @vite-ignore */`, no URL `import()` anywhere; `csp: null`; `assetProtocol.scope ["**"]`. | **K1:** the loader uses `readTextFile` + `import(blob: URL)` — the spec's own alternative — which never touches the asset origin, works on `localhost:5173` and `tauri.localhost` alike, and gives hot reload a fresh module URL for free. The asset-origin spike becomes moot; the manual acceptance demo (install the example theme in `tauri dev` AND in a release build) is the real-origin proof. |
| "`mkdir(join(appDataDir(), 'plugins'))` before `readDir`" | `mkdir` is never called in `src`; `@tauri-apps/api/path` has zero importers; `appDataDir()` is granted by `core:default` → `core:path:allow-resolve-directory` (there is no `allow-app-data-dir` permission in Tauri 2). | No ACL change to discover/install: `fs:default` (app-dir sets) AND the blanket `**` scopes both cover `mkdir/readDir/readTextFile/readFile/writeFile/copyFile/exists`. |
| "uninstall needs `fs:allow-remove`" | Confirmed: no `remove`/`rename` permission; the capability file has 13 `fs:allow-*` entries, all `**`. | **Q1** (ask-first, C23). The code path is written for both answers: `PluginFs.remove` optional → absent = tombstone. |
| `PluginHost` has enable/disable/unregister | No: `register/activateAll/activate/deactivate/list/contextOf/executeNode/reset` only; `deactivate` keeps the entry (`status: "registered"`); re-`register` throws BAD_MANIFEST; `enabled` is only settable at register time (`DISABLED_CORE_PLUGINS` is an in-memory Set). | Task 2 adds `setEnabled(id, on)` and `unregister(id)`. |
| Persisted plugin state exists | No: `KERNEL_STORES = { probeCache, settings, secrets }`, `KERNEL_DB_VERSION = 2`; `PluginRecord.enabled` lives in memory only. | **K3:** `plugins` store, `KERNEL_DB_VERSION = 3` (the kernelDb header names Phase 8 as an adder). |
| Consent screen shows "author" | `PluginManifestSchema` is `strictObject` with NO `author`/`description` — a third-party `plugin.json` with `author` is BAD_MANIFEST today. | **K5:** `author?` + `description?` (both optional strings) join the schema. |
| Host validates manifests | `register` calls `PluginManifestSchema.safeParse`, not `parsePluginManifest` → the namespace/commands cross-check (`manifests.ts:227-230`) runs nowhere in production. | Task 1 switches the host to `parsePluginManifest` (core manifests already pass). |
| Themes are torn down with the plugin | `ctx.themes.register` is `guarded(() => registerTheme(...))` — the disposer `registerTheme` returns is NOT tracked; a deactivated plugin's theme stays registered, and if it is the active theme nothing restores the default. | Task 2: track the disposer; `unregisterTheme` re-applies `default` when the removed theme was active (the gate's "uninstall restores"). |
| Settings specs are removed with the plugin | `SettingsAccess` has no unregister; `registerSettings` only overwrites; `PluginsCard` would keep showing an uninstalled plugin's form via `settingsService.describe()`. | Task 2: `settingsService.unregisterSettings(id)` + `clearPlugin(id, { secrets })`; `SettingsAccess.unregisterSettings`. |
| A bundle can `import "react"` | Nothing is on `window`/`globalThis`; React is bundled only; the only requirement on a plugin component is `typeof === "function"`. | **K9:** `globalThis.BCV = { apiVersion: 1, React, h: React.createElement, Fragment }` set by app wiring before any bundle loads. A theme-only plugin needs none of it. |
| `import.meta.glob("/docs/handbook/**/*.md")` from outside `src/` is untested | Two tests already glob `/docs/handbook/*.md` with `?raw` and pass (vitest = the same Vite pipeline); Vite root = repo root; `eager: true` inlines the strings at build time. Untested only in a browser build. | Task 8 step 1 = the 5-minute build spike (`vite build` with the glob module in `src/`). Frozen at build time is fine: the handbook ships with the app. |
| `docs` tab id | Taken by the Documents tab. | Docs Hub = tab `docs-hub`, namespace `docsHub` (spec, pre-flight). |
| Markdown renderer | None; no sanitizer; zero `dangerouslySetInnerHTML` in the repo. | **K11:** `marked` lexer → React elements; raw HTML tokens render as text; no `innerHTML` ever. |
| `references/` folders | None exist; `DocsManifestSchema.entry` is the literal `"docs/index.md"`. | Convention (not schema): every `.md` under `docs/` is a page; `index.md` is the entry; `references/*.md` are sub-pages. The schema stays. |
| `scripts/sync-skills.mjs` | Promised in 8 places, does not exist; no `bcv-plugin-<id>` skill folder; `.husky/pre-commit` = `npm run check`. | Task 10. |
| `scripts/checklinks.mjs` (bcv-docs skill) | Does not exist. | Out of scope; the skill line is corrected to say so (Task 11). |
| `env_var` + env fallback "go away in Phase 8" (Phase 7 log, `settings.md:56`) | Still present: `main.rs:16-22`, `src/docs/openrouterKey.ts:15`. | **Q3** (Rust change; announced and approved in Phase 7 — confirm). |
| The architecture guide in the Hub | `docs/architecture` = 1.6 MB; the handbook = 116 KB. | **K11d:** the Hub bundles the handbook + plugin docs only; the 17 chapters stay out of the app bundle (backlog: a lazy chunk). |

## 1. Global constraints (verbatim from the spec / CLAUDE.md)

- Gates: `npm run check` before every commit; `npm run build` before ending a session. Vitest is Node — kernel code never touches DOM/Tauri directly (`tests/kernelImports.test.ts`: nothing under `src/kernel/` imports react, @xyflow, @tauri-apps, zustand, or a slice folder — `plugins` is a slice).
- ALL user-initiated mutations go through `dispatch()`; new user actions = commands with zod schemas in `src/commands/defs/`, catalogued in `docs/handbook/command-catalog.md`; UI `.tsx` files never call a doorway (`tests/commandGate.test.ts`).
- "installed plugins are arbitrary code with `**` disk access — the consent screen must say so" (spec P8.2). "Trust v1 = everything installed is `trusted` (full ctx) behind consent."
- "`ui/bundle.js` MUST be a single self-contained ESM file (no relative/bare imports)" (pre-flight B8).
- Zip-slip guards: "`..`, absolute paths, a size cap" for `unzipSync`.
- Ask first: ACL widening (C23 — `fs:allow-remove`), new dependencies beyond the prompt's list (`marked` IS on the list), Rust changes, data deletion, changing an invariant, skipping a gate.
- Never delete user data: uninstall confirms, names what goes, and asks about the plugin's secrets.
- Secrets never in events/logs/snapshots (C30); a `docsHub.indexed` payload is plain JSON (no Maps, no markdown bodies).
- Docs currency (I14): handbook, chapters, Docs Hub content, `.claude/skills`, CLAUDE.md — every phase. Small commits `phase-8: <what> (<why>)`.
- Invariants in play: I1 (browser mode keeps working — installed plugins feature-detect Tauri), I2 (Tauri smoke), I3/I4 (gates), I12 (commands), I13 (citizenship — every installed plugin's lines carry its `pluginId`), I14 (docs currency).

## 2. Decisions (K1–K16 — recorded in chapter 17 at the end)

| # | Decision | Why | Rejected |
| --- | --- | --- | --- |
| K1 | **Loader = `readTextFile(bundle)` → `Blob` → `URL.createObjectURL` → `import(/* @vite-ignore */ url)` → revoke.** | Works on every origin (dev, release, browser tests with a fake importer); no dependence on `http://asset.localhost`; a future CSP needs only `script-src blob:`; every import is a fresh URL, so hot reload needs no cache-bust trick. | Asset-origin `import(convertFileSrc(path))` — origin-dependent, untested, and a relative import inside the bundle would 404 the same way. |
| K2 | The service is kernel code with injected adapters: `PluginFs` (paths, read/write, optional `remove`), `BundleImporter(code, id) → module namespace`, `PluginStatePersistence`. Tauri + blob live in `src/plugins/installed/`. | Kernel folder rule; tests use an in-memory fs and a fake importer. | A Rust-side loader (new crate, Rust change). |
| K3 | `broll-kernel` v3 adds the `plugins` store: one `InstalledRecord` per id `{ id, version, enabled, consentedVersion, declinedVersion, installedAt, tombstone }`. | The kernelDb header reserves Phase 8 a store; the settings service cannot hold a record per plugin. | A JSON string under the `kernel` pseudo-plugin. |
| K4 | **Consent:** a discovered plugin whose `version !== consentedVersion` is registered `enabled:false` and flagged `needsConsent` (unless `declinedVersion === version`). Accept → consented + enabled + activated. Decline → listed, inert, no re-ask until the version changes. A version change re-asks. | Spec P8.2; a new version may request new contributions. | Consent once per id forever. |
| K5 | Manifest gains `author?: string` and `description?: string` (optional; schema stays `strictObject`). The host validates with `parsePluginManifest`. | The consent screen names the author; the namespace/commands cross-check must run for third-party manifests. | A separate `plugin.json`-only schema. |
| K6 | Host API: `setEnabled(id, on)` (persists nothing — the service does), `unregister(id)` (deactivates, removes the entry, un-registers settings specs). Events: `plugin.disabled { pluginId }` (host), `plugin.installed { pluginId, version, origin: "appData" }` (service: first discovery of an id and every install). | Hot reload and uninstall need a removal path; the PluginsCard already listens on `plugin.*`. | `host.reset()` for reload (wipes everything). |
| K7 | **Uninstall:** `plugins.uninstall { id, confirm: <the id>, forgetSecrets }` — deactivate, unregister, delete settings values, optionally the secrets, then `fs.remove(dir)` if granted (Q1 = yes) else write a tombstone record and tell the user the folder path to delete by hand. If the active theme was the plugin's, `default` is re-applied and the `theme` setting reset. | Spec; "never delete user data" — the confirm names what goes; the secrets question is explicit. | Silent folder deletion; deleting secrets by default. |
| K8 | **Install:** `plugins.install { path, replace? }` where `path` is a folder or a `.zip` (the picker is UI: `openDialog` in the settings plugin's card). Folder → walk + copy (per-file 20 MB / total 50 MB / 2,000 entries caps). Zip → `unzipSync` (fflate, already a dependency) with guards: reject `..` segments, absolute/drive/UNC paths, backslashes normalised, the same caps; a single top-level wrapper folder is stripped when `plugin.json` sits inside it. Destination `<appData>/plugins/<manifest.id>/` (the manifest's id, not the folder name). Same id already installed → refuse unless `replace` (the UI asks "Replace vX with vY?"); replace = unregister + overwrite + re-consent. | Spec; upgrades are the common path for an author. | Only fresh installs. |
| K9 | **SDK global:** `globalThis.BCV = Object.freeze({ apiVersion: 1, React, h: React.createElement, Fragment })` (`src/plugins/sdkGlobal.ts`) before any bundle loads. Bundles that render components use `const { React } = globalThis.BCV`. | One React instance (hooks must come from the host's copy); a bare `import "react"` cannot resolve from a blob URL. | An import map (index.html + build config; fragile under Vite hashing). |
| K10 | Trust v1: every installed plugin is `trusted` (full ctx) behind consent; `PluginTrust` unchanged. | Spec. The ctx surface stays the eventual capability boundary. | A new `untrusted` level with nothing to gate yet. |
| K11 | **Docs Hub:** core plugin `docs-hub` (tab order 35, global, icon `BookMarked`); sources = (a) `import.meta.glob("/docs/handbook/**/*.md")`, (b) `import.meta.glob("/src/plugins/*/docs/**/*.md")` for in-repo plugins, (c) installed plugins' `docs/**/*.md` read from disk — only ENABLED (active) plugins' docs are indexed; render = `marked.lexer` → React elements (no `innerHTML`, raw HTML → text); relative `.md` links resolve inside the Hub; `#anchors` scroll; external links copy to the clipboard with a toast (no shell/opener capability — no ACL widening for a link). `docsHub.indexed { count, groups: [{ id, title, pages }] }` after every (re)index; reindex on `plugin.activated|deactivated|disabled|installed`. | Spec; a declined plugin's markdown never renders; the handbook is bundled at build time (frozen — fine, it ships with the app). | `dangerouslySetInnerHTML` + a sanitizer; a YAML dependency. |
| K11d | The architecture guide (1.6 MB) stays OUT of the Hub. | Bundle size; the guide is for developers with the repo open. Backlog: a lazy chunk. | Bundling it. |
| K12 | **sync-skills:** `node scripts/sync-skills.mjs` writes `.claude/skills/bcv-plugin-<id>/SKILL.md` (+ `references/`) with the marker `<!-- AUTO-SYNCED from src/plugins/<id>/docs/index.md — edit the plugin's docs/, not this copy. -->` after the frontmatter; deletes only mirrors that carry the marker whose source is gone; `--check` exits 1 on drift. `npm run check` runs `--check`; `.husky/pre-commit` runs the writer then `git add .claude/skills` then `npm run check`. Handbook pages are not mirrored (the spec says plugin docs; `bcv-kernel` already points at the handbook). | Spec P8.4; hand-written skills are never touched. | Mirroring at build time only. |
| K13 | Remove the Phase 7 one-phase shims (`src/processes/ProcessesView.tsx`, `src/prompts/*`, `src/docs/SettingsView.tsx`, `src/terminal/*`); importers move to the plugin paths. | Phase 7 log promised it; two paths for one module is drift. | Keeping them. |
| K14 | Plugins live under `appDataDir()` = `%APPDATA%\com.tavio.brollcanvas\plugins` (Roaming). | The spec's ACL scope variable is `$APPDATA`; plugin folders are small; a roaming profile carrying the user's plugins is a feature. | `appLocalDataDir()`. |
| K15 | Boot: `registerCoreCommands → registerCorePlugins → settings → theme → installed (discover + register) → plugins (activateAll) → theme again if the stored theme differs from the active one → app`. Consent overlay opens after `ready`. | A stored theme owned by an installed plugin does not exist until that plugin activates. | Activating installed plugins before settings load. |
| K16 | Browser mode: `PluginFs` is `null` → the service lists nothing; `plugins.install/uninstall/reload` throw `NOT_AVAILABLE` "Installed plugins need the desktop app"; the card says so once. | I1. | A `webkitdirectory` browser installer. |
| K17 | `plugins.*` commands: `plugins.list` is agent-visible (read-only); `consent`, `enable`, `disable`, `install`, `uninstall`, `reload` accept `source: "ui"` only. | Enabling arbitrary code is a human decision; for a program the confirm is a lookup (the Phase 7 rule). | Agent-visible enable/disable. |
| K18 | `TopBar.ICONS` grows (`BookMarked`, `Puzzle`, `Palette`, `Sparkles`, `Box`, `Layers`, `Wand2`); an unknown icon name falls back to `Puzzle` with one warn line. | A third-party tab today renders no icon silently. | An icon-URL field. |

## 3. Ask-first (answer with the go)

| Q | Question | Recommendation |
| --- | --- | --- |
| **Q1** | Grant `fs:allow-remove` scoped to `$APPDATA/plugins/*` and `$APPDATA/plugins/**` in `src-tauri/capabilities/default.json` so **Uninstall** deletes the plugin folder? (C23: an ACL widening — narrow, purpose-bound, the app's own folder.) | **Yes.** No → uninstall v1 = disable + tombstone + "delete this folder by hand: <path>" (already implemented as the fallback). |
| **Q2** | Add `marked` (MIT, ~40 KB) as the markdown parser? The spec names it ("so it is not an ask-first surprise"); confirming because §0.1 makes dependencies ask-first. | **Yes.** |
| **Q3** | Remove the Rust `env_var` command and the `OPENROUTER_API_KEY` environment fallback (announced in the Phase 7 plan and `settings.md`: "go away in Phase 8")? The Documents secret lives in Settings → Plugins → Documents since Phase 7. | **Yes.** |

## 4. File map

**Kernel (no React/Tauri/zustand):**
- Modify `src/kernel/protocol/manifests.ts` — `author?`, `description?`; `PluginRecord.origin` unchanged.
- Modify `src/kernel/protocol/events.ts` — payload docs for `plugin.installed`, `plugin.disabled`, `docsHub.indexed` (names already declared).
- Modify `src/kernel/services/kernelDb.ts` — `KERNEL_DB_VERSION = 3`, `KERNEL_STORES.plugins`.
- Create `src/kernel/services/pluginStateIdb.ts` — `createIdbPluginStatePersistence(open = openKernelDb)`.
- Modify `src/kernel/services/settings.ts` — `unregisterSettings(pluginId)`, `clearPlugin(pluginId, { secrets })`, `specsFor(pluginId)`.
- Modify `src/kernel/registry/themes.ts` — `unregisterTheme(id)` re-applies `default` when active; `registerTheme` disposer calls it.
- Modify `src/kernel/plugins/context.ts` — `SettingsAccess.unregisterSettings`, `PluginHost.setEnabled/unregister`.
- Modify `src/kernel/plugins/host.ts` — `parsePluginManifest`, `setEnabled`, `unregister`, tracked theme disposer, `plugin.disabled`.
- Create `src/kernel/plugins/installed.ts` — `createInstalledPluginsService(deps)`, `PluginFs`, `BundleImporter`, `InstalledRecord`, `InstalledPlugin`, zip guards (`extractPluginZip`), copy walk.
- Create `src/kernel/docs/docsIndex.ts` — `parseFrontmatter`, `extractHeadings`, `slugify`, `buildIndex`, `searchDocs`, `resolveDocLink`.

**App wiring / plugins:**
- Create `src/plugins/installed/tauriFs.ts` — `createTauriPluginFs()` (`appDataDir` + `join` from `@tauri-apps/api/path`; `mkdir/readDir/readTextFile/readFile/writeFile/exists/copyFile/remove` from `@tauri-apps/plugin-fs`; `remove` only present when Q1 = yes).
- Create `src/plugins/installed/blobImporter.ts` — `importBundleFromSource(code, id)`.
- Create `src/plugins/sdkGlobal.ts` — `installSdkGlobal()`.
- Create `src/plugins/installedWiring.ts` — the service singleton `installedPlugins` (fs = Tauri or null), `discoverInstalledPlugins()` boot step, `installedDocsReader`.
- Modify `src/plugins/hostWiring.ts` — SDK global, `applyStoredTheme` re-run, `ICONS`.
- Modify `src/BrollCanvasApp.tsx` — the `installed` boot step.
- Create `src/commands/defs/plugins.ts` — `plugins.list/consent/enable/disable/install/uninstall/reload`; register in `src/commands/registerCore.ts`.
- Modify `src/plugins/settings/PluginsCard.tsx` — installed rows: toggle, Reload, Uninstall (dialog with the secrets checkbox), "Install plugin…" (folder / zip picker), consent badge; `src/plugins/settings/ConsentOverlay.tsx` (new, `ctx.ui.overlay("plugin-consent", …)`); `src/plugins/settings/commands.ts` — `listPlugins` rows gain `needsConsent`.
- Create `src/plugins/docs-hub/{manifest.ts,index.ts,store.ts,sources.ts,render.tsx,DocsHubView.tsx,docs/index.md}`; register in `src/plugins/registerCore.ts`.
- Modify `src/canvas/TopBar.tsx` — `ICONS` (K18).
- Modify `src/styles.css` — `.docs-hub`, `.dh-side`, `.dh-body`, `.md-*` (headings, code, table, blockquote), `.consent-*`, `.plugin-actions` (tokens only; new colours = tokens).
- Delete the shims (K13); modify their importers.
- Modify `src-tauri/src/main.rs` (Q3), `src-tauri/capabilities/default.json` (Q1), `src/docs/openrouterKey.ts` (Q3).
- Create `examples/plugins/storm-theme/{plugin.json,ui/bundle.js,docs/index.md}` — the acceptance-demo plugin (also the loader test fixture).
- Create `scripts/sync-skills.mjs`; modify `package.json` (`check`), `.husky/pre-commit`; generated `.claude/skills/bcv-plugin-{processes,prompts,settings,terminal,docs-hub}/SKILL.md`.
- Tests: create `tests/pluginLoader.test.ts`, `tests/docsIndex.test.ts`, `tests/docsHubPlugin.test.ts`; modify `tests/pluginHost.test.ts`, `tests/settingsService.test.ts` (v3), `tests/themes.test.ts`, `tests/pluginSettings.test.ts`, `tests/commandCatalog.test.ts` (rows), `tests/eventsCatalog.test.ts`, `tests/protocol.test.ts` (author), `tests/kernelImports.test.ts` (unchanged — must stay green).
- Docs: create `docs/handbook/installing-plugins.md`, `docs/handbook/plugin-author-quickstart.md`; modify `plugins.md`, `settings.md`, `events.md`, `command-catalog.md`, `theming.md`, `index.md`; chapters 00/01/03/07/13/15/16/17; skills `bcv-plugin-author`, `bcv-kernel`, `bcv-docs`; `CLAUDE.md` ("After Phase 8"); `CHANGELOG.md`.

## 5. Interfaces (the names every task uses)

```ts
// src/kernel/plugins/installed.ts
export interface PluginFs {
  pluginsDir(): Promise<string>;                 // "<appData>/plugins" — NOT created here
  join(...parts: string[]): string;
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;            // recursive
  readDir(path: string): Promise<{ name: string; isDirectory: boolean }[]>;
  readTextFile(path: string): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  remove?(path: string): Promise<void>;          // recursive; absent ⇒ tombstone mode (Q1 = no, or browser)
}
export type BundleImporter = (code: string, id: string) => Promise<Record<string, unknown>>;
export interface InstalledRecord { id: string; version: string; enabled: boolean; consentedVersion: string | null; declinedVersion: string | null; installedAt: number; tombstone: boolean }
export interface PluginStatePersistence { getAll(): Promise<InstalledRecord[]>; put(r: InstalledRecord): Promise<void>; delete(id: string): Promise<void> }
export interface InstalledPlugin { id: string; dir: string; manifest?: PluginManifest; record: InstalledRecord; needsConsent: boolean; declined: boolean; problem?: KernelErrorLike }
export interface InstalledPluginsDeps { fs: PluginFs | null; importBundle: BundleImporter; host: PluginHost; state: PluginStatePersistence; hub: EventHub; log: HostDeps["log"]; toast(msg: string, level?: ToastLevel): void; settings: Pick<SettingsService, "clearPlugin"> ; now?(): number }
export interface InstalledPluginsService {
  discover(): Promise<void>;                    // boot: ensure dir ("no plugins dir yet" once), read, validate, register; never throws
  list(): InstalledPlugin[];
  consent(id: string, accept: boolean): Promise<void>;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  install(path: string, opts?: { replace?: boolean }): Promise<{ id: string; version: string; replaced: boolean }>;
  uninstall(id: string, opts: { forgetSecrets: boolean }): Promise<{ removed: boolean; dir: string }>;
  reload(id: string): Promise<void>;
  readDocs(id: string): Promise<{ path: string; markdown: string }[]>;   // docs/**/*.md of one installed plugin (the Hub's source c)
  available(): boolean;                          // fs !== null
  reset(): void;
}
export function createInstalledPluginsService(deps: InstalledPluginsDeps): InstalledPluginsService;
export function extractPluginZip(bytes: Uint8Array): { files: Record<string, Uint8Array>; stripped: string | null };  // throws KernelError("BAD_MANIFEST" | "REJECTED") on zip-slip / caps
export const INSTALL_CAPS = { fileBytes: 20 * 1024 * 1024, totalBytes: 50 * 1024 * 1024, entries: 2000 } as const;

// src/kernel/plugins/host.ts additions
setEnabled(id: string, enabled: boolean): Promise<void>;   // false: deactivate → status "disabled" → emit plugin.disabled; true: status "registered" → activate
unregister(id: string): Promise<void>;                     // deactivate if needed, drop the entry, deps.settings.unregisterSettings?.(id)

// src/kernel/docs/docsIndex.ts
export interface DocSource { id: string; group: string; groupTitle: string; version?: string; path: string; markdown: string }
export interface DocHeading { level: 1 | 2 | 3 | 4; text: string; slug: string }
export interface DocEntry extends DocSource { name: string; title: string; description: string; headings: DocHeading[]; body: string }
export interface DocHit { id: string; title: string; groupTitle: string; score: number; slug?: string; snippet: string }
export function parseFrontmatter(md: string): { data: Record<string, string>; body: string };
export function slugify(text: string): string;
export function extractHeadings(body: string): DocHeading[];
export function buildIndex(sources: DocSource[]): DocEntry[];
export function searchDocs(entries: DocEntry[], query: string, limit?: number): DocHit[];
export function resolveDocLink(from: DocEntry, href: string, entries: DocEntry[]): { id: string; slug?: string } | null;
```

Commands (`src/commands/defs/plugins.ts`, all in `src/commands/`):

| Command | Params | Result | Who |
| --- | --- | --- | --- |
| `plugins.list` | `{}` | `{ available, dir, plugins: InstalledRow[] }` where `InstalledRow = { id, name, version, author?, description?, dir, enabled, status, needsConsent, declined, problem?, contributions: { tabs: {id,title}[], nodeTypes: {id,name}[], themes: {id,name}[], settings: {key,label,secret}[], commands: string[], docs: boolean } }` | agents too |
| `plugins.consent` | `{ id, accept }` | `{ enabled }` | UI only |
| `plugins.enable` / `plugins.disable` | `{ id }` | `{ status }` | UI only |
| `plugins.install` | `{ path, replace? }` | `{ id, version, replaced }` | UI only |
| `plugins.uninstall` | `{ id, confirm, forgetSecrets }` (`confirm` must equal `id`) | `{ removed, dir }` | UI only |
| `plugins.reload` | `{ id }` | `{ status }` | UI only |
| `docsHub.search` | `{ query, limit? }` | `{ hits: DocHit[] }` | agents too |
| `docsHub.open` | `{ id, slug? }` | `{ id }` (also `view.set docs-hub`) | agents too |
| `docsHub.reindex` | `{}` | `{ count }` | agents too |

---

## 6. Tasks

### Task 0 — Build spike for the out-of-`src` glob (5 minutes, no commit on its own)
- [ ] Create `src/plugins/docs-hub/sources.ts` with `export const HANDBOOK = import.meta.glob("/docs/handbook/**/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;` and a temporary import from `src/main.tsx`; run `npm run build`; confirm `dist/assets/*.js` contains `bcv-handbook-commands` (grep). Remove the temporary import. Record the outcome in the Task 8 commit message.

### Task 1 — Protocol + persistence: manifest `author`, the `plugins` store, event payloads
**Files:** modify `src/kernel/protocol/manifests.ts`, `src/kernel/protocol/events.ts`, `src/kernel/services/kernelDb.ts`; create `src/kernel/services/pluginStateIdb.ts`; tests `tests/protocol.test.ts`, `tests/settingsService.test.ts` (the v2 store assertion becomes v3), new `tests/pluginLoader.test.ts` (persistence section).
- [ ] Test: a manifest with `author: "Ada"` and `description: "…"` parses; `author: 5` fails with the path `author` in the detail.
- [ ] Test: `KERNEL_DB_VERSION === 3`, `KERNEL_STORES.plugins === "plugins"`; `createIdbPluginStatePersistence()` round-trips `put/getAll/delete` on fake-indexeddb; opening a v2 database upgrades in place (settings survive).
- [ ] Implement; `docs/handbook/events.md`: move `plugin.installed { pluginId, version, origin }`, `plugin.disabled { pluginId }`, `docsHub.indexed { count, groups }` into real rows.
- [ ] Commit: `phase-8: manifest author/description, broll-kernel v3 plugins store, Phase 8 event payloads (P8.1/P8.2 groundwork, K3/K5)`.

### Task 2 — Host: `setEnabled`, `unregister`, `parsePluginManifest`, theme + settings teardown
**Files:** modify `src/kernel/plugins/{context,host}.ts`, `src/kernel/registry/themes.ts`, `src/kernel/services/settings.ts`; tests `tests/pluginHost.test.ts`, `tests/themes.test.ts`, `tests/settingsService.test.ts`.
- [ ] Tests (host): `setEnabled(id,false)` on an active plugin → tab gone, commands gone, status `disabled`, `plugin.disabled` emitted with `{ pluginId }` and ctx `pluginId`; `setEnabled(id,true)` → active again, a retained old ctx still refused; `unregister(id)` → `list()` no longer has it, `register` with the same id succeeds afterwards, `deps.settings.unregisterSettings` called; a manifest whose command lacks the namespace prefix is refused by `register` (BAD_MANIFEST, detail names the command).
- [ ] Tests (themes): a plugin registers theme `storm`, `applyTheme("storm")`, the plugin deactivates → `listThemes()` has no `storm`, `activeTheme() === "default"`, the applier received the default map; `unregisterTheme` of a non-active theme leaves the active one alone.
- [ ] Tests (settings): `unregisterSettings("weather")` → `describe()` has no `weather`; `clearPlugin("weather", { secrets: false })` deletes the stored values, keeps the secret; `{ secrets: true }` deletes the secret too; `settings.changed` emitted per key with no value.
- [ ] Implement. `theme.set` and `applyTheme` unchanged; `unregisterTheme` emits nothing itself — the host emits `theme.changed { id: "default" }` through the hub when it restores (the applier is app-side).
- [ ] Commit: `phase-8: host setEnabled/unregister, parsePluginManifest in register, themes and settings torn down with their plugin (P8.2 groundwork, K6)`.

### Task 3 — The installed-plugins service: discover, consent, enable/disable, reload
**Files:** create `src/kernel/plugins/installed.ts`; test `tests/pluginLoader.test.ts` (with an in-memory `PluginFs` — `memFs(files: Record<string,string|Uint8Array>)` — and a fake importer `modules: Record<string, () => Record<string, unknown>>`).
- [ ] Tests: (1) no plugins dir → `mkdir` called, one info line "no plugins dir yet — created <dir>", `list()` empty; (2) two folders: `good/` (`plugin.json` + `ui/bundle.js`) and `bad/` (`plugin.json` with `id: "Bad Id"`) → `good` registered, `bad` skipped with an error line whose text contains `BAD_MANIFEST` and the folder name, `list()` shows `bad` with `problem.code === "BAD_MANIFEST"`, the app never throws; (3) a folder without `ui/bundle.js` → `problem.code === "NOT_FOUND"`, detail names the expected path; (4) a folder whose name differs from `manifest.id` → skipped, detail says "folder <name> must be named <id>"; (5) a bundle whose module has no `activate` function → `problem.code === "BAD_PLUGIN"` ... (use `BAD_MANIFEST` if `BAD_PLUGIN` is not a KernelError code — check `src/kernel/protocol/errors.ts`; add the code only if the enum is open); (6) first discovery: `plugin.installed` emitted, record created `{ enabled: false, consentedVersion: null }`, host status `disabled`, `needsConsent === true`; (7) `consent(id, true)` → record `{ enabled: true, consentedVersion: "1.0.0" }`, host status `active`, the plugin's tab listed; (8) `consent(id,false)` → `declined`, no tab, no re-ask on a second `discover()` with the same version; (9) new version on disk → `needsConsent` again; (10) `setEnabled(false)` persists; a fresh service over the same `state` + `discover()` → registered disabled without asking; `setEnabled(true)` → active; (11) `reload(id)` → the importer called twice, the second module's `activate` ran, the first module's `deactivate` ran, host has exactly one entry; (12) tombstone records are skipped at discovery and hidden from `list()`; (13) `fs === null` → `available() === false`, `discover()` is a no-op, `list()` empty.
- [ ] Implement `createInstalledPluginsService`: `discover` = `ensureDir` → `readDir` → for each directory: read `plugin.json` → `parsePluginManifest` → folder-name check → `readTextFile(ui/bundle.js)` → `importBundle(code, id)` → `typeof mod.activate === "function"` → `host.register(manifest, mod.activate as Activate, { trust: "trusted", origin: "appData", enabled: record.enabled && consented })` — every step contained per plugin (`toKernelError`, `log("error", "plugins", …)`, `problem` recorded). The bundle's `deactivate` export is wrapped: `activate: async (ctx) => { await mod.activate(ctx); return mod.deactivate }` if the host's `Activate` returns the deactivate fn (check `context.ts` — Phase 7 `Activate` returns `void | Deactivate | Promise<…>`).
- [ ] Commit: `phase-8: installed-plugins service — discovery with contained failures, consent state in broll-kernel.plugins, enable/disable round-trip, reload (P8.1/P8.2, K1-K4)`.

### Task 4 — Install (folder / zip with zip-slip guards) and uninstall (remove or tombstone)
**Files:** modify `src/kernel/plugins/installed.ts`; test `tests/pluginLoader.test.ts` (install/uninstall section; zips built with `zipSync` from fflate in the test).
- [ ] Tests: folder install copies `plugin.json`, `ui/bundle.js`, `docs/index.md`, `assets/a.png` into `<dir>/<id>/`, registers, emits `plugin.installed`, needs consent; a zip with a wrapper folder `storm-theme/plugin.json` installs (stripped); zip entries `../evil.js`, `C:/evil.js`, `/evil.js`, `a\\..\\b.js` → `REJECTED` with the entry name in the detail and NOTHING written; > `INSTALL_CAPS.entries` entries or an entry above `fileBytes` → `REJECTED`; a zip without `plugin.json` → `BAD_MANIFEST`; same id installed → `REJECTED` "already installed — replace?" unless `replace: true` (then the old entry is unregistered, files overwritten, `replaced: true`, consent re-asked when the version changed); the source folder's own name is irrelevant (`manifest.id` names the destination).
- [ ] Tests (uninstall): with `fs.remove` → folder gone, record deleted, host entry gone, settings values gone, secret kept when `forgetSecrets: false` and gone when `true`, the active theme (the plugin's) restored to `default` and the `theme` setting reset, `plugin.deactivated` emitted; without `fs.remove` → `removed: false`, record `tombstone: true`, folder still there, a warn line with the path; `uninstall` of an unknown id → `NOT_FOUND`.
- [ ] Implement `extractPluginZip` (pure: normalise `\\`→`/`, reject `..` segments / leading `/` / `^[A-Za-z]:` / `^//`, caps, wrapper detection) and the copy walk (`readDir` recursion + caps; files only, no symlink following — `readDir` entries that are neither file nor dir are skipped).
- [ ] Commit: `phase-8: install from a folder or a .zip with zip-slip guards and size caps; uninstall removes the folder or tombstones, clears settings, asks about secrets, restores the default theme (P8.2, K7/K8)`.

### Task 5 — App wiring: Tauri fs adapter, blob importer, SDK global, boot step, `plugins.*` commands
**Files:** create `src/plugins/installed/{tauriFs,blobImporter}.ts`, `src/plugins/sdkGlobal.ts`, `src/plugins/installedWiring.ts`, `src/commands/defs/plugins.ts`; modify `src/commands/registerCore.ts`, `src/plugins/hostWiring.ts`, `src/BrollCanvasApp.tsx`, `src-tauri/capabilities/default.json` (Q1), `docs/handbook/command-catalog.md`; tests `tests/commandCatalog.test.ts` (rows + snapshot), `tests/coreCommands.test.ts` (the UI-only guard: `plugins.enable` from source `agent` → `REJECTED`).
- [ ] `createTauriPluginFs()` — `pluginsDir = join(await appDataDir(), "plugins")`; `remove` present only if `REMOVE_GRANTED` (a const set per Q1).
- [ ] `importBundleFromSource(code, id)` — `const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" })); try { return await import(/* @vite-ignore */ url) } finally { URL.revokeObjectURL(url) }`.
- [ ] `installSdkGlobal()` — freeze `{ apiVersion: 1, React, h: createElement, Fragment }` onto `globalThis.BCV`; `declare global { var BCV: BcvSdk | undefined }`.
- [ ] Boot: `await step("installed plugins", discoverInstalledPlugins)` between `theme` and `plugins`; `activatePlugins` ends with `if (storedTheme !== activeTheme()) applyStoredTheme()`.
- [ ] Commands + catalog rows (7 `plugins.*` rows, undo `none`, availability `always`).
- [ ] Commit: `phase-8: Tauri plugin fs + blob-URL bundle importer + globalThis.BCV, the installed boot step, plugins.* commands (P8.1/P8.2, K1/K9/K15/K17)`.

### Task 6 — Settings UI: consent overlay, toggles, install/uninstall/reload
**Files:** create `src/plugins/settings/ConsentOverlay.tsx`, `src/plugins/settings/InstallPluginButton.tsx`, `src/plugins/settings/UninstallDialog.tsx`; modify `PluginsCard.tsx`, `commands.ts` (`listPlugins` rows: `needsConsent`, `author`), `index.ts` (overlay registration), `src/styles.css`; tests `tests/pluginSettings.test.ts` (rows carry `needsConsent`; the overlay is registered).
- [ ] Consent overlay copy (verbatim): title "Enable <name> <version>?" · "by <author>" (or "author not stated") · "This plugin will add:" + one line per contribution kind with the exact ids (tabs, node types, themes, settings — secrets marked "secret", commands, docs) · the warning box: "An installed plugin is arbitrary code. Once enabled it runs inside B-Roll Canvas with the same power as the app itself: it can read and write any file on this computer (`**` disk access), reach the network, and use every command. Enable only plugins from authors you trust. You can disable or uninstall it any time in Settings → Plugins." · buttons **Not now** (decline) / **Enable** (accept).
- [ ] PluginsCard: for `origin === "appData"` rows — the toggle (dispatches `plugins.enable/disable`), **Reload** (dev), **Uninstall…** (dialog: names the folder, the settings, "also forget its N secrets" checkbox, type the id to confirm), a "needs consent" badge with **Review**; card header gains **Install plugin…** (folder) and **Install .zip…** (both `openDialog` → `plugins.install`; on `REJECTED already installed` → confirm → `replace: true`). In the browser the header shows "Installed plugins need the desktop app" and no buttons (K16).
- [ ] Commit: `phase-8: consent overlay (exact contributions + the arbitrary-code warning), Plugins card toggles, install folder/zip, uninstall dialog with the secrets question, dev reload (P8.2, K4/K7)`.

### Task 7 — The example plugin + the two handbook pages
**Files:** create `examples/plugins/storm-theme/{plugin.json,ui/bundle.js,docs/index.md}`, `docs/handbook/installing-plugins.md`, `docs/handbook/plugin-author-quickstart.md`; test `tests/pluginLoader.test.ts` (the fixture installs end-to-end from `import.meta.glob("/examples/plugins/storm-theme/**", …)` raw strings; the bundle is imported by the test through a `Function` evaluator that strips the `export` keywords — or by the fake importer returning the parsed module shape).
- [ ] `plugin.json`: `{ id: "storm-theme", namespace: "stormTheme", name: "Storm theme", version: "1.0.0", apiVersion: 1, author: "B-Roll Canvas examples", description: "A deep-blue theme — the install demo.", contributes: { themes: [{ id: "storm", name: "Storm (deep blue)" }], docs: { entry: "docs/index.md", title: "Storm theme" } } }`.
- [ ] `ui/bundle.js`: `export function activate(ctx) { ctx.themes.register({ id: "storm", name: "Storm (deep blue)", tokens: { "--bg": "#0b1020", "--panel": "#111a33", "--accent": "#5b8cff", … } }); ctx.log.info("Storm theme ready — pick it in Settings → Theme"); }` (no React).
- [ ] `installing-plugins.md` (user-facing, every term defined): where plugins live, the folder layout, install from a folder/zip, the consent screen and what "arbitrary code" means, enable/disable, uninstall (what goes, the secrets question, the by-hand path when removal is not granted), reload, troubleshooting (BAD_MANIFEST lines in the Terminal, the folder-name rule, the single-file bundle rule).
- [ ] `plugin-author-quickstart.md`: the 3-file theme plugin start to finish, `globalThis.BCV` for components, the bundle contract (one ESM file, no imports), `docs/index.md` frontmatter, versioning re-asks consent, hot reload, what the ctx offers (link to `plugins.md`).
- [ ] Commit: `phase-8: the storm-theme example plugin (the acceptance demo and the loader fixture), installing-plugins.md, plugin-author-quickstart.md (P8.2 gate)`.

### Task 8 — The docs index (kernel) + build spike result
**Files:** create `src/kernel/docs/docsIndex.ts`; test `tests/docsIndex.test.ts`.
- [ ] Tests: `parseFrontmatter` handles quoted and bare values, a missing block (`data = {}`, body = whole), CRLF; `extractHeadings` returns levels 1–4 with slugs (`"Words first"` → `words-first`, duplicates suffixed `-2`), ignores headings inside fenced code; `buildIndex` sets `title` from frontmatter `title`, else the first `# `, else the file name, `name`/`description` from frontmatter; `searchDocs("confirm word")` ranks `settings.md` first with a heading hit and a snippet; empty query → `[]`; `resolveDocLink(from, "command-catalog.md")` → the sibling entry; `"#the-plugins-card"` → same entry + slug; `"references/manifest.md"` → the sub-page; `"https://x"` → null; the handbook glob (all 11 pages) indexes with 11 non-empty descriptions.
- [ ] Commit: `phase-8: docs index — hand-rolled frontmatter, headings with slugs, search over titles/descriptions/headings, in-hub link resolution (P8.3; the /docs/handbook glob builds into dist — spike passed)`.

### Task 9 — The Docs Hub plugin
**Files:** `npm i marked` (Q2); create `src/plugins/docs-hub/{manifest.ts,index.ts,store.ts,sources.ts,render.tsx,DocsHubView.tsx,docs/index.md}`; modify `src/plugins/registerCore.ts`, `src/canvas/TopBar.tsx` (ICONS), `src/styles.css`, `docs/handbook/command-catalog.md`, `docs/handbook/events.md`; tests `tests/docsHubPlugin.test.ts`, `tests/commandCatalog.test.ts`.
- [ ] Tests: activating `docs-hub` on a fresh host registers tab `docs-hub` (order 35, global) and `docsHub.search/open/reindex`; after activation `docsHub.indexed` was emitted with `{ count ≥ 15, groups }` (handbook 11 + five core plugin docs) and the payload passes `assertPayloadSerializable`; `docsHub.search { query: "confirm word" }` returns a hit in the `bcv-handbook` group; a disabled plugin's docs are not in the index and re-appear after `setEnabled(true)` (reindex on `plugin.activated`); `render.tsx`'s `tokensToTree` (the pure part, no React — returns `{ tag, props, children }` nodes) turns `<script>alert(1)</script>` into a text node and renders headings, lists, fenced code, tables, links.
- [ ] `render.tsx`: `marked.lexer(md, { gfm: true })` → walk → React elements; `html` tokens → `<span>{raw}</span>`; links: `.md`/`#` → `docsHub.open` on click; `http(s)` → `navigator.clipboard.writeText` + toast "Link copied — paste it in a browser"; images → `<img>` only for in-repo `data:`/relative assets of installed plugins (`convertFileSrc` through `toMediaSrc`), else the alt text.
- [ ] `DocsHubView.tsx`: left `dh-side` (search box; groups = "Kernel handbook", each plugin's `docs.title` with its version badge; pages as tree rows), right `dh-body` (rendered page; the frontmatter `description` under the title). Selected page + query in the zustand store; `view.set docs-hub` from `docsHub.open`.
- [ ] CSS with tokens only (`.md-h2` reuses `.panel-title`'s display font; code blocks = `--font-mono` 12 px on `--bg-well`; tables with `--border`).
- [ ] Commit: `phase-8: the Docs Hub plugin — handbook + enabled plugins' docs in one tab, marked tokens rendered as React (no innerHTML), search, in-hub links, docsHub.indexed (P8.3, K11)`.

### Task 10 — `scripts/sync-skills.mjs` + wiring
**Files:** create `scripts/sync-skills.mjs`; modify `package.json` (`check` += `&& node scripts/sync-skills.mjs --check`), `.husky/pre-commit` (`node scripts/sync-skills.mjs && git add .claude/skills` then `npm run check`); generated `.claude/skills/bcv-plugin-{processes,prompts,settings,terminal,docs-hub}/SKILL.md`.
- [ ] Script: for every `src/plugins/*/docs/index.md` → frontmatter kept verbatim, the AUTO-SYNCED marker line, the body; `docs/references/*.md` → `references/`; folders under `.claude/skills/bcv-plugin-*` whose `SKILL.md` carries the marker and whose source is gone are deleted; `--check` prints each stale path and exits 1 with "run: node scripts/sync-skills.mjs". Idempotent (running twice changes nothing).
- [ ] Run it; verify `npm run check` is green and a deliberate edit to `src/plugins/terminal/docs/index.md` makes `--check` fail until re-synced (then revert the edit).
- [ ] Commit: `phase-8: sync-skills — plugin docs mirrored into .claude/skills with the AUTO-SYNCED marker, --check in npm run check, writer in the pre-commit hook (P8.4, K12)`.

### Task 11 — Shims out, `env_var` out (Q3), docs currency
**Files:** delete `src/processes/ProcessesView.tsx`, `src/prompts/{promptsStore,promptsCore,types,canvasOut}.ts`, `src/prompts/{PromptPicker,PromptsView}.tsx`, `src/docs/SettingsView.tsx`, `src/terminal/{terminalStore.ts,TerminalPanel.tsx,ActionsPanel.tsx}` and repoint importers; modify `src-tauri/src/main.rs` (drop `env_var`, `ENV_ALLOWLIST`), `src/docs/openrouterKey.ts` (settings only; the toast becomes CONFIG_MISSING's detail); docs: `plugins.md` ("What Phase 8 adds" → present tense), `settings.md` (§ Documents secret), `theming.md` (third-party theme), `events.md`, `index.md` (+2 pages), chapters 00 (per-phase), 01 (folder map: `examples/`, `src/plugins/installed`, `docs-hub`), 03 (§5.1 main.rs, §5.4 capabilities, §7.4 item 1 gains "and so can an installed plugin"), 07 (item: install a plugin), 13 (Settings → Plugins), 15 (tests list, the check script), 16 (glossary: consent, tombstone, bundle, zip-slip, Docs Hub, skill mirror), 17 (Phase 8 migration log + vocabulary + K1–K18); skills `bcv-plugin-author` (installed plugins, `globalThis.BCV`, the example), `bcv-kernel` (installed service, host additions), `bcv-docs` (Docs Hub sources, sync-skills; drop the `checklinks.mjs` claim); `CLAUDE.md` "After Phase 8"; `CHANGELOG.md`.
- [ ] `cargo check` clean; `tests/kernelImports.test.ts`, `tests/tabsRegistry.test.ts` green; the raw-source drift tests green.
- [ ] Commits: `phase-8: the Phase 7 shims removed, importers on the plugin paths (K13)`; `phase-8: env_var and the environment fallback removed — the Documents key lives in Settings (Q3)`; `phase-8: docs currency — handbook, chapters, skills, CLAUDE.md, changelog (I14)`.

### Task 12 — Review round, gate, memory
- [ ] Three-lens review via Agent subagents (design/UX; tests/regressions; spec conformance incl. C23/C29/C30 and the kernel folder rule) → one fix commit.
- [ ] `bash scripts/verify.sh` → `PASS: gate green`; `npm run build`; `cargo check`.
- [ ] Memory: Phase 8 done; next = Phase 9.
- [ ] Report with the manual smokes (below).

## 7. Manual smokes (the user runs these — I cannot drive the Tauri window)

1. `npm run tauri dev` → Settings → Plugins → **Install plugin…** → pick `examples/plugins/storm-theme` → the consent screen lists "1 theme: storm" and the warning → **Enable** → Settings → Theme → "Storm (deep blue) (storm-theme)" → the whole app turns blue with zero source edits. Terminal shows `storm-theme` lines under their own channel.
2. Toggle the plugin off → the theme picker loses Storm, the app is back to the default; on → Storm is back (the stored theme re-applies).
3. **Uninstall…** → the dialog names the folder and asks about secrets (0) → type `storm-theme` → the folder is gone from `%APPDATA%\com.tavio.brollcanvas\plugins` (Q1 = yes) or a "delete by hand" line names it (Q1 = no); the app is on the default theme.
4. Edit `examples/plugins/storm-theme/ui/bundle.js` (change `--accent`), re-install with **replace**, or **Reload** on an installed copy → the new accent shows.
5. Zip the example folder, install the `.zip` → same result. A zip with a `../` entry → refused with the entry name in the Terminal.
6. Docs Hub tab → the sidebar shows "Kernel handbook" (11 pages) + Processes, Prompts, Settings, Terminal, Docs Hub, Storm theme; search "confirm word" → Settings page; click `command-catalog.md` inside a page → it opens in the Hub.
7. Release build (`npm run tauri build` → run the MSI'd exe): repeat 1 (this is the `tauri.localhost` origin proof).
8. `npm run dev` in Chrome: Settings → Plugins says "Installed plugins need the desktop app"; the Docs Hub works.

## 8. Risks

- **`import()` of a blob URL in WebView2** — supported (ES modules from `blob:` URLs are standard; WebView2 = Chromium); the fake importer covers tests; smoke 1 is the proof. Fallback if it ever fails: `readTextFile` + `new Function` is NOT acceptable (no ESM exports) — the asset-origin import would be the next attempt.
- **A hot-reloaded module keeps the old instance alive** — documented; timers a plugin started must be cleared in its `deactivate` (the citizenship contract says so).
- **`marked` breaking changes** — pinned exact version; only `lexer` is used.
- **Bundle size** — handbook 116 KB of strings + marked ~40 KB.
- **The pre-commit hook stages generated skills** — the writer runs before `check`; a failing sync fails the commit loudly.
