# FP1-6 — Library as a plugin: implementation plan

> Working plan (session continuity). Spec: `docs/FEATURE_PACK_1_PROMPT.md` §3.6 + Phase FP1-6
> (6.1 SDK gaps, 6.2 the move, 6.3 keep every behaviour), ledger F16 / F18, ch11, the ch17
> backlog row of 2026-08-30. **Status: BUILT 2026-09-05** (the user's go: "Complete the entire feature
> pack we will test everything later") — built in b966854; the docs + three-lens review in the last commit; the as-built record is ch17's FP1-6 section.

## What the harvest found

- The slice: 15 files / 3,665 lines under `src/library/` (types, libraryCore, libraryFs,
  libraryStorage — its own `broll-library` IndexedDB, libraryStore, LibraryView with the
  Sidebar / Toolbar / Grid / **Editor** / ChipEditor, Timeline + waveform, AutoInput, StarRow,
  exporter, canvasBridge, canvasIn, useItemSrc, settingsSection). Registered today by CORE code:
  the tab in `hostWiring.ts`, the sidebar panel in `src/sidebar/register.ts` (FP1-4), the
  temporary `library-meta` Inspector section in `src/inspector/register.ts` (FP1-2), the four
  `library.*` commands in `src/commands/defs/bridges.ts`, the settings section at module eval.
- Eleven core importers: `openMediaEditor.ts` (librarify), `bridges.ts`, `canvasBuilder.ts` +
  `DocsView.tsx` (Documents builds B-Roll canvases from library items and embeds the Library),
  `InspectorPanel.tsx` + `useShortcuts.ts` (the editor's Esc / yield), `libraryMeta.tsx`,
  `nameInfo.tsx` (an item's size), `trimSpeed.tsx` (`getPeaks` — a generic Web Audio util),
  `hostWiring.ts`, `sidebar/LibraryPanel.tsx`.
- The Editor (`LibraryView.tsx` lines 852–1317) is the right pane of the Library tab and the
  Documents embed: name, a video stage with a same-origin blob for scrubbing, transport keys
  (`editor.*`, W/S speed, Ctrl+A/D trim nudges), the Timeline (waveform + in/out), Take
  screenshot, Fullscreen (the legacy src form), Copy image (Ctrl+C), the metadata form, facts.
  `item.edit { inSec, outSec, speed }` is the item's trim + speed, written on a 350 ms debounce.
- The SDK gaps named in ch17's backlog: a `useMediaUrl` hook for plugins, reactive command
  detection, a left panel slot (closed in FP1-4). The spec adds `ctx.project`,
  `ctx.databases.open`, `ctx.inspector.registerSection`, `ctx.sidebar.registerPanel`.

## Decisions (logged in ch17 at the end)

1. **The SDK gaps close in the kernel host** (`context.ts` / `host.ts`): `ctx.project { current,
   onChange }` from an injected `HostDeps.project` (the kernel never reads the projects store);
   `ctx.databases.open(name, { version, stores })` → a thin `idb` wrapper
   (`src/kernel/services/pluginDb.ts`) that refuses names outside `broll-<pluginId>` and joins
   the factory reset through `registerAppDatabase`; `ctx.media.useUrl` = the app's `useMediaUrl`
   injected through `HostDeps.media` (optional in deps so test hosts stay small; a host without
   it answers null); `ctx.inspector.registerSection` / `ctx.sidebar.registerPanel` are sugar
   over the FP1-2 / FP1-4 contribution points. Installed bundles get `BCV.useMediaUrl` too.
2. **The plugin is `src/plugins/library/`, id + namespace `library`**, a CORE plugin registered
   in `src/plugins/registerCore.ts` before the provider. The files move as they are (git mv);
   `activate(ctx)` registers the tab, the sidebar panel, the Inspector section, the settings
   section, the five commands, and hands the ctx to the store (posters through
   `ctx.media.useUrl`). The tab / panel / section registrations leave core.
3. **Core reaches the Library only through a seam it owns**: `src/docs/libraryAccess.ts` — an
   interface (`items`, `roots`, `useItemSrc`, the embed component) with an EMPTY default; the
   plugin's activation fills it and deactivation clears it. Documents (canvasBuilder, DocsView)
   read the seam; nothing in core imports `src/plugins/library` (the gate test greps). The
   `library.*` commands stay reachable by NAME (`run("library.…")`) with `hasCommand` guards
   where a button must hide.
4. **The Editor is deleted** (F18). The Library tab's (and the Documents embed's) right pane is
   `ItemPreview`: **MediaView** (the one preview box — a node-like view of the item, so trim /
   speed / the live override work unchanged) + trim & speed rows (RangeDual + SliderRow, the
   on-demand waveform from `src/media/waveform.ts` — moved out of the slice as a core util) +
   Take screenshot / Fullscreen / Copy image + the ref-02 metadata form (`ItemMetaForm`, shared
   with the Inspector section). Trim + speed commit through the new plugin command
   `library.setItemEdit {itemId, inSec, outSec, speed}` (`undo: "none"` — the Library keeps no
   history; whole clip + 1× stores no edit, as before). Keys kept: Esc closes, Ctrl+C copies an
   image, the `editor.*` transport keys, Ctrl+A/D (+Shift) trim nudges; W/S speed nudges are
   dropped (the speed slider has the keyboard). `Timeline.tsx` and the same-origin scrubbing
   blob go with the editor (MediaView plays the media-plane URL).
5. **The temporary core `library-meta` section is removed**; the plugin's `InspectorLibraryMeta`
   contributes the same form with `appliesTo: { predicate: node has data.libraryItemId }`
   (library-backed nodes) — plus Send to Library for media not in the Library yet. `nameInfo`
   stops reading the library (the size fact lives in the plugin's section).
6. **The yield rule loses its Library-editor clause**: MediaView yields to the fullscreen viewer
   only (the left-dock Library panel never mounts a preview pane). `useShortcuts` drops the
   editor's Esc branch.
7. **Roster**: `library.addItemToCanvas / assignItemFrame / screenshotToCanvas /
   sendNodeToLibrary` become PLUGIN commands (same names — the plugin's namespace is `library`),
   plus `library.setItemEdit`. Core count 112 → 108; the catalog marks the five `*(plugin:
   library)*`.
8. Not built: content-addressed ids, sidecar manifests, the search grammar, export and worker
   scanning are untouched by the spec's own rule; `libraryStorage` keeps opening its database
   itself (the new `ctx.databases.open` is exercised by tests and offered to the next plugin —
   re-plumbing a working store through it is churn without gain; logged).

## Tasks (one commit each, `fp1-6:` prefix)

1. **SDK gaps** — context / host / pluginDb / hostWiring / sdkGlobal; `tests/sdkGaps.test.ts`;
   handbook plugins.md rows.
2. **The move** — git mv, imports rewritten, `manifest.ts` / `index.ts` / `commands.ts` /
   `access.ts` / `LibraryPanel.tsx` / `InspectorLibraryMeta.tsx`; the seam; core importers
   re-plumbed; registrations out of core; roster + catalog; tests re-pointed; the plugin-path test
   + grep gate (`tests/library.plugin.test.ts`); `tests/library.characterization.test.ts`.
3. **The preview pane** — `ItemPreview` + `ItemMetaForm`, `library.setItemEdit`, the editor and
   Timeline deleted, `src/media/waveform.ts`, CSS.
4. **Docs + review + gates** — the plugin's `docs/index.md`, handbook (plugins, inspector,
   media-plane, sidebar-and-dock, index), ch11 note, ch17 section + the backlog row closed,
   CHANGELOG, CLAUDE.md "After FP1-6", skills; the three-lens review; `verify.sh` + build; memory.
