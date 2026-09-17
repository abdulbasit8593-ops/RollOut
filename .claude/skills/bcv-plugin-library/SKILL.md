---
name: bcv-plugin-library
description: The Library plugin of B-Roll Canvas (FP1-6) — the media library tab (directories scanned into content-addressed items with sidecar manifests, filters and the @category / #tag search grammar, Export B-Rolls), the left-dock Library panel, the Inspector's Details / Library section, the preview pane that replaced the clip editor (MediaView + trim & speed + screenshot), its six commands, its own database, and how core reaches it only through a seam; use when working on the Library, sending media between the canvas and the Library, or converting another slice.
---
<!-- AUTO-SYNCED from src/plugins/library/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Library

**In one sentence:** the Library is where your media lives as *items* — every file under the directories you add, scanned into one record per unique content (so the same clip in two folders is one item with two locations), with names, tags, categories, stars, a colour label, a trim window and a speed — and since FP1-6 it is a plain plugin: a tab, a dock panel, an Inspector section, a settings card and six commands, all registered from `activate(ctx)`.

## Words first

- **Item** — one piece of media by *content*: its id is `br_` plus the fingerprint of the bytes (the same bytes anywhere = the same id). Its metadata lives in the plugin's database (`broll-library`) and in a **sidecar manifest** (`.broll-library.json`) written beside the files, so another machine adopts your tags.
- **Root** — a directory you added (or `Canvas · <name>` for media sent from a canvas). Scans run as cancellable `library.scan` runs, hashed by the media worker when the setting allows (Phase 11).
- **Search grammar** — type anywhere on the Library tab: plain words match names and descriptions, `@word` filters a category, `#word` a tag.
- **Edit** — an item's non-destructive trim (`inSec`, `outSec`) and `speed`. The preview honours it, Export B-Rolls renders it; the file never changes (I16).
- **The seam** — `src/state/libraryAccess.ts`: core code (Documents, the Inspector's rename mirror, the legacy fullscreen viewer) never imports this plugin; it reads a small interface the plugin fills at activation and empties at deactivation.

## What it contributes
- The global tab `library` (order 20, icon `LibraryBig`).
- The left-dock panel `library` (order 20): the same screen in canvas-embed mode — double-click adds an item to the canvas, right-click assigns an image as a frame / ingredient of the selected generators. The All / Videos / Images filter is three icons (FP2-0); an embed's filters never leak into the tab.
- **Thumbnails (FP2-0)**: a card shows its poster (1280 px since FP2-0; hover plays the clip). A card with no poster and no probe running shows a **retry** button — a failed probe is logged in the Terminal ("no preview for …"); a poster whose bytes are gone is made again on sight.
- The Inspector section `library-meta` (Details tab, order 20, media nodes): the ref-02 form for library-backed nodes, or **Send to Library** for finished media not filed yet.
- The Settings card **Library hygiene** (remove offline items, **Regenerate thumbnails** — every video poster made again at 1280 px, for libraries scanned before FP2-0 — reset, seed test items).
- Commands: `library.addItemToCanvas`, `library.assignItemFrame`, `library.screenshotToCanvas`, `library.sendNodeToLibrary`, `library.setItemEdit` (the trim + speed of one item) and `library.setItemMeta` (name / description / categories / tags / stars / colour — the metadata form dispatches it, so an agent can tag and rate items too). Neither is undoable — the Library keeps no history.
- Its database `broll-library` (on the factory-reset list).

## The preview pane (what replaced the editor)

Double-click an item in the tab (or the Documents picker) and the right pane opens: **MediaView** (the one preview box — the item seen as a media node, so trim, speed and the live override work exactly as on the canvas; it yields to the fullscreen viewer, keeps the mute toggle, and learns a clip's length from the decoder when the probe never ran), the trim range (zoom, scroll, the on-demand waveform) and the snapping speed slider, **Take screenshot** (the current frame → a PNG in the Library and beside the clip on the canvas), **Fullscreen**, **Copy image**, then the metadata form. Keys: Ctrl+Space play / pause, Ctrl+Shift+Space restart from In, F screenshot, ←/→ frames, Ctrl+←/→ 5 s, Ctrl+A / Ctrl+D pull In / Out inward (with Shift: outward), Ctrl+C copies an image, Esc closes. The old editor's W/S speed nudges went — the speed slider has arrow keys.

## How core reaches it

Nothing in `src/` outside `src/plugins/library/` imports the plugin (a test greps for it). Documents reads items and roots — and embeds the picker — through `useLibraryAccess()`; the Inspector's `node.rename` mirrors a name through `libraryAccess().store`; the legacy fullscreen viewer's F key takes a screenshot the same way. When the plugin is off, the seam is an empty store: Documents shows "the Library plugin is switched off", renames mirror nothing, nothing throws. The data model (`LibraryItem`, `LibraryRoot`, `LibraryEmbed`) is protocol (`src/kernel/protocol/libraryTypes.ts`), so core and the plugin share one shape.

## Honest limits
- The Library keeps no undo history: metadata and edits are commands (`library.setItemMeta` / `library.setItemEdit`, both `undo: "none"`) that write straight to its store, as the old forms did.
- `libraryStorage` still opens its database itself; `ctx.databases.open` (the SDK door built for this conversion) is exercised by tests and offered to the next plugin. Likewise the store reads the projects store directly rather than `ctx.project`.
- Moved as-is means the plugin still reaches a few kernel singletons directly rather than through ctx: the command bus (`dispatch` in `LibraryView`), the event hub and the run registry (`libraryStore`), the databases list (`libraryStorage`), the URL cache (`libraryFs`, `LibraryView`), and the core `posterUrls` on the non-hook poster paths (`useLibraryPoster` is the one that goes through `ctx.media.useUrl`). The Studio stays the reference for a plugin built on the public ctx alone; these are the next conversion's cleanup list.
- The Inspector section shows for every media node (`dataTypes: ["media"]`) — the form for library-backed ones, **Send to Library** for the rest — rather than only for library-backed nodes as the plan first said.
- Content-addressed ids, sidecar manifests, the search grammar, export and worker scanning are untouched by this conversion — by the spec's own rule.

## Sound files (2026-09-17)

The scan takes audio too (`mp3 wav m4a aac ogg flac opus wma aiff`): a sound file is a Library item with `mediaKind: "audio"` — a dark tile with a waveform mark, its length probed through an `<audio>` element (no poster). The kind filter has a fourth button (the waveform) in the Library tab and in the canvas dock's Library panel: **audio only**. The preview pane plays it through the AudioView. Dragging a sound file onto the canvas makes an **audio asset** card (`asset` with `kind: "audio"`, drawn as its waveform) that plays in the Inspector, joins the Studio pool and a sequence's audio track. *Send to Library* files an Audio card the same way.

