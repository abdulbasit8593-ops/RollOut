---
name: bcv-plugin-library
description: The Library plugin of B-Roll Canvas — the media library tab (directories scanned into content-addressed items with sidecar manifests, filters and the @category / #tag search grammar, Export B-Rolls), the left-dock Library panel, the Inspector's Library section, the preview pane (MediaView + trim & speed + screenshot), sound files as items, its six commands, its own database, and how core reaches it only through a seam; use when working on the Library, sending media between the canvas and the Library, or converting another slice into a plugin.
---
<!-- AUTO-SYNCED from src/plugins/library/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Library

## Purpose

The Library is where your media lives as *items*: every file under the directories you add, scanned into one record per unique content, with a name, a description, tags, categories, stars, a colour label, a non-destructive trim window and a speed. It is the B-roll shelf the canvas and the Documents tab pick from, and the place where a clip made on the canvas is filed for later.

We want one identity per piece of media (the same clip in two folders is ONE item with two locations), metadata that travels with the files (so another machine adopts your tags), a search that is fast to type, and edits that never touch the bytes on disk. And we want the whole thing to be a plain plugin: a tab, a dock panel, an Inspector section, a settings card and six commands, all registered from `activate(ctx)`, so core never imports it.

We achieve this with content-addressed ids (`br_` plus a fingerprint of the bytes), a *sidecar manifest* (`.broll-library.json`, a small file written beside the media that holds the items' metadata), scans that run as cancellable kernel runs hashed by the media worker, a two-character search grammar (`@category`, `#tag`), a preview pane built from the same MediaView the canvas uses, and a *seam* (`src/state/libraryAccess.ts` — a small interface core owns with an empty default) that the plugin fills at activation and empties at deactivation.

**In one sentence:** every file under the directories you add, scanned into one item per unique content, described by metadata that lives in the plugin's database and beside the files, reachable from the canvas, the Inspector and the Documents tab — and switched off as one piece.

## Words first

- **Item** — one piece of media by *content*: its id is `br_` plus the fingerprint of the bytes (the same bytes anywhere = the same id). Its metadata lives in the plugin's database (`broll-library`) and in a **sidecar manifest** (`.broll-library.json`) written beside the files, so another machine adopts your tags.
- **Root** — a directory you added (or `Canvas · <name>` for media sent from a canvas). Scans run as cancellable `library.scan` runs, hashed by the media worker when the `kernel.workerHash` setting allows, else in the page (the same digest, a slower lane — I1).
- **Search grammar** — type anywhere on the Library tab (a binding the plugin adds to the tab's key root, `tab:<id>`; it stands aside while the preview pane is open): plain words match names and descriptions, `@word` filters a category, `#word` a tag; everything autocompletes.
- **Edit** — an item's non-destructive trim (`inSec`, `outSec`) and `speed`. The preview honours it, Export B-Rolls renders it; the file never changes (I16).
- **The seam** — `src/state/libraryAccess.ts`: core code (Documents, the Inspector's rename mirror, the fullscreen viewer, the controller's boot step) never imports this plugin; it reads a small interface the plugin fills at activation and empties at deactivation.

## What it contributes

- The global tab `library` (order 20, icon `LibraryBig`): the grid (hover plays a clip, a double-click opens the preview pane), the roots sidebar, the filters, Export B-Rolls (every edited clip rendered with its trim and speed into a folder you pick; untouched clips are byte-copied).
- The left-dock panel `library` (order 20): the same screen in canvas-embed mode with its own head (`EmbedHead`: the title, the search box, the videos / images / audio toggles — a pressed toggle clicked again means everything). Double-click adds an item to the canvas, right-click assigns an image as the start / end frame or an ingredient of the selected generators. An embed's filters never leak into the tab.
- **Thumbnails**: a card shows its poster (1280 px; hover plays the clip). A card with no poster and no probe running shows a **retry** button — a failed probe is logged in the Terminal ("no preview for …"); a poster whose bytes are gone is made again on sight.
- The Inspector section `library-meta` (Details, order 20, for media AND audio cards): the full metadata form (description, categories, tags, stars, colour, then the facts) for every media card. A card already in the Library edits its item at once; a card not filed yet shows the same form and its first commit files the card (`library.sendNodeToLibrary`) before writing the metadata (`DraftMetaForm`).
- The Settings card **Library hygiene** (order 40): **Remove offline items**, **Regenerate thumbnails** (every video poster made again at 1280 px, and its 480 px card thumbnail with it; the Processes tab shows the progress), **Reset library** (behind a confirm popup; files on disk are untouched), **Seed 5,000 test items** (a developer button that proves the grid at scale).
- Commands: `library.addItemToCanvas {itemId}`, `library.assignItemFrame {itemId, slot}` (images only; the selected video generators), `library.screenshotToCanvas` (UI-only: places an ingested screenshot beside its clip), `library.sendNodeToLibrary {nodeId}` (a ready video, image or audio card under a `Canvas · <name>` root), `library.setItemEdit {itemId, inSec, outSec, speed}` (the trim + speed of one item; the whole clip at 1× clears the edit) and `library.setItemMeta {itemId, patch}` (name / description / categories / tags / stars / colour — the metadata form dispatches it, so an agent can tag and rate items too). The last two are `undo: "none"` — the Library keeps no history.
- Its database `broll-library` (on the factory-reset list).

## The preview pane

Double-click an item in the tab (or the Documents picker) and the right pane opens: **MediaView** (the one preview box — the item seen as a media node, so trim, speed and the live override work exactly as on the canvas; it yields to the fullscreen viewer, keeps the mute toggle, and learns a clip's length from the decoder when the probe never ran), the trim range (zoom, scroll, the on-demand waveform) and the snapping speed slider, **Take screenshot** (the current frame → a PNG in the Library under the category `screenshot` and beside the clip on the canvas), **Fullscreen**, **Copy image**, then the metadata form. Keys (the `editor.*` actions, rebindable in Settings → Shortcuts): Ctrl+Space play / pause, Ctrl+Shift+Space restart from In, Shift+S screenshot, ←/→ three frames, Ctrl+←/→ 5 s, Ctrl+A / Ctrl+D pull In / Out inward (with Shift: outward), Ctrl+C copies an image, Esc leaves a field, else closes the pane. These keys are the app key router's `library.preview` surface (`keys.ts`, registered through `ctx.surfaces`): the pane takes the keys when it opens and keeps them until you click another panel; its bindings act on the mounted pane's handle (`previewHandle.ts`), so without a pane nothing is taken. A dialog or the fullscreen viewer on top owns the keys first. A slider's live value stays local while it moves and one command commits on release (I19).

## Sound files

The scan takes audio too (`mp3 wav m4a aac ogg flac opus wma aiff`): a sound file is a Library item with `mediaKind: "audio"` — a dark tile with a waveform mark, its length probed through an `<audio>` element (no poster). The kind filter has a fourth button (the waveform) in the Library tab and in the canvas dock's Library panel: **audio only**. The preview pane plays it through the AudioView. Dragging a sound file onto the canvas makes an **audio asset** card (`asset` with `kind: "audio"`, drawn as its waveform) that plays in the Inspector, joins the Studio pool and a sequence's audio track. *Send to Library* files an Audio card the same way.

## How core reaches it

Nothing in `src/` outside `src/plugins/library/` imports the plugin (`tests/library.plugin.test.ts` greps for it; the plugin registry is the one exception). Documents reads items and roots — and embeds the picker — through `useLibraryAccess()`; the Inspector's `node.rename` mirrors a name through `libraryAccess().store`; the fullscreen viewer's screenshot key takes a screenshot the same way; the controller keeps a `library` boot step through the seam. When the plugin is off, the seam is an empty store: Documents shows "the Library plugin is switched off", renames mirror nothing, nothing throws. The data model (`LibraryItem`, `LibraryRoot`, `LibraryEmbed`) is protocol (`src/kernel/protocol/libraryTypes.ts`), so core and the plugin share one shape. A core component that calls a seam-provided hook remounts on `present`, because a hook count may not change between renders.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Items are content-addressed: `br_` + a fingerprint of the bytes; both doors (a scan, a card sent from the canvas) fingerprint the stored bytes | The same clip must be ONE item wherever it sits; a name or a path proves nothing | An identity hash of the path (two items per clip) |
| Metadata lives in the database AND in a sidecar manifest beside the files | Another machine (or a re-scan) adopts the tags; the database alone would tie them to one install | Database only |
| Scans are cancellable `library.scan` runs, hashed by the media worker behind `kernel.workerHash` with the in-page fallback | A scan is slow work with a lifecycle (Processes shows it, Cancel stops it); the worker keeps the page responsive; the fallback keeps the digest identical (I1) | An uncancellable loop in the page |
| Scans create runs through the registry directly (`createRun` / `safeTransition`) | A plugin `RunHandle` cannot reach the `interrupted` state a scan needs | Threading a handle through the scan |
| The run's OWNER wears the unresponsive verdict: the scan subscribes to `worker.statusChanged` and flags its own run | The worker wiring cannot know which runs ride the worker | Flagging every active run from the wiring |
| Core reaches the Library through a SEAM core owns with an empty default store, filled at activation | The grep gate ("nothing in core imports the plugin") plus the core places that genuinely need it; an empty store degrades to nothing instead of throwing when the plugin is off | A command per read; dynamic imports (still an import); leaving Documents coupled |
| The preview pane's keys are the `library.preview` key surface and the type-anywhere search a row on the tab's key root, both through `ctx.surfaces` | One key owner per event: the pane owns its keys after the double-click that opened it, and a modal above it (a dialog, the fullscreen viewer) owns them first — no yield checks | Two window capture listeners that checked the palette and the fullscreen viewer by hand |
| The Library's TYPES are protocol (`kernel/protocol/libraryTypes.ts`) | The seam and Documents need the item shape; a type import of the plugin would trip the gate | Duplicating the shape in the seam |
| `library.*` keep their names as PLUGIN commands (the namespace IS `library`) | Saved recipes and agents already know them | Renaming to `libraryPlugin.*` |
| There is no clip editor: the pane is MediaView + trim / speed rows; trim + speed commit per gesture through `library.setItemEdit` | One preview box everywhere (I17); the Library keeps no history, so a command with `undo: "none"` is honest | A second `<video>` and timeline; wrapping the pane's edits in canvas undo |
| The metadata form dispatches `library.setItemMeta` (a strict partial patch) | I18: every control is a command, so an agent can name, tag and rate items | Direct store writes from the form |
| The Inspector section applies to every media and audio card, not only library-backed ones; a card not filed yet gets the same form and is filed on its first commit | Describing a clip must never meet a "Send to Library" hurdle first | A predicate on `libraryItemId`; a separate Send button |
| The Documents clip card remounts on `present` | The seam's empty hook calls no hooks while the plugin's calls `useMediaUrl`; a toggle with a card on screen would change the hook count | An empty hook with a matching hook shape (couples core to the plugin forever) |
| The Inspector's MediaView yields to a hidden canvas tab (`yieldSlot={fullscreen \|\| !onCanvas}`) | The hidden canvas stays mounted (I9); its `<video>` would keep decoding and driving the shared playhead behind the Library pane | A per-surface playhead |
| The preview pane's video drives the Inspector clock; the readout and the range's marker are drawn from it, a range click is `requestSeek(sec, "library")` | No React render per frame in the pane; the newest driver wins, so the pane and the canvas Inspector never fight | A playhead store written per frame |
| `libraryStorage` opens `broll-library` itself; the store reads the projects store directly | Re-plumbing a working store through `ctx.databases.open` / `ctx.project` is churn without a behaviour; those SDK doors exist for the next plugin | Converting the store now |
| The plugin reaches a few kernel singletons directly (the command bus, the event hub, the run registry, the databases list, the URL cache, core `posterUrls`) and says so | The citizenship claim must not overstate; the Studio is the reference for a ctx-only plugin | Pretending the public ctx is the only door |
| The canvas embed draws its own head (`EmbedHead`) and the dock hides its generic head for it (`data-panel="library"`); the inner directory sidebar is not mounted there | Roots are chosen in the Library tab; a hidden sidebar would still subscribe and lay out; one panel needs a custom head, so the attribute hook suffices | A `sidebarPanels.head` contribution; keeping the toggle |
| Kind toggles: videos / images / audio; a pressed toggle clicked again means everything | "All" needs no fourth button in the embed | A three-way switch |
| Posters are 1280 px; a card with no poster and no probe running shows a RETRY, never an endless spinner | A poster must be sharp on a large card; a spinner that never ends hides a failed probe | 340 px posters; silent failure |
| Sound files are items (`mediaKind: "audio"`) with no poster, probed through `<audio>`; on the canvas they become `asset` cards with `kind: "audio"` | Sound is media everywhere (the pool, the sequences, the Inspector) through one duck-typed predicate | A separate audio library |
| The Library keeps no undo history | Metadata and edits are small, idempotent writes; a history would need snapshots of the whole store | Wrapping the store in canvas undo |
| A screenshot files under the category `screenshot` and lands beside its clip on the canvas (`library.screenshotToCanvas`) | The frame belongs to the clip it came from, in both places | A screenshot that only downloads |
| `useItemSrc` is asked only while an item is hovered and falls back to the disk location | A Library grid must not read every clip on mount | Resolving every source at mount |

## Honest limits

- The Library keeps no undo history: metadata and edits are commands (`library.setItemMeta` / `library.setItemEdit`, both `undo: "none"`) that write straight to its store.
- `libraryStorage` opens its database itself; `ctx.databases.open` is exercised by tests and offered to the next plugin. Likewise the store reads the projects store directly rather than `ctx.project`.
- The plugin reaches a few kernel singletons directly rather than through ctx: the command bus (`dispatch` in `LibraryView`), the event hub and the run registry (`libraryStore`), the databases list (`libraryStorage`), the URL cache (`libraryFs`, `LibraryView`), and the core `posterUrls` on the non-hook poster paths (`useLibraryPoster` is the one that goes through `ctx.media.useUrl`). The Studio stays the reference for a plugin built on the public ctx alone; these are the next cleanup list.
- The Inspector section shows for every media or audio card — the form for library-backed ones, the filing form for the rest.

