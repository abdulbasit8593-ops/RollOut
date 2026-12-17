# 13. The Library: the B-roll library plugin

## Purpose

The Library is the long-term store of clips. A B-roll editor collects hundreds of videos, images and sound files across many folders; the Library turns those folders into one catalogue that can be searched, tagged, rated, trimmed and exported, without ever moving a file. The user points it at directories; the Library scans them, gives every distinct file one *item*, keeps the item's metadata in its own database, and writes a small *sidecar manifest* beside the files so the metadata travels with the folder to another machine.

Three ideas shape the whole part. **Content addressing**: an item's id is derived from the bytes of the file, not from its path, so a renamed, moved or copied file is still the same item, and two identical files anywhere collapse into one item with two locations. **Catalogue, don't move**: files stay exactly where the user put them; the Library only records where they are. **Everything is a command**: every write to an item (its name, tags, stars, colour, trim, speed) and every move between the Library and the canvas goes through a `library.*` command on the command bus, so an agent can file and tag clips exactly as the user does.

The Library is a plain plugin. Its folder `src/plugins/library/` contributes a global tab, the left dock's Library panel, the Inspector's Library section, a "Library hygiene" settings card, six commands, two key tables and one database, all from `activate(ctx)`. Nothing outside that folder imports it. The few core places that genuinely need it (Documents, the Inspector's name and tag mirrors, the fullscreen viewer, the controller) reach it through a *seam* that core owns: an interface with an empty default that the plugin fills at activation and clears at deactivation. That is what lets the plugin be switched off without a single crash.

The Library's pictures follow the app's media pipeline ([chapter 09](09-the-media-pipeline.md)). A grid of thousands of tiles must scroll and hover like the canvas does, so every tile draws its stored picture through the same card media layer the canvas cards use: the 480 px thumbnail (the 1280 only on a very large tile), decoded before it is shown, the clip playing on hover over the kept picture. Every probe writes its picture — a video's poster, an image's own copy — through the one picture writer, so each item has a thumbnail and never decodes its whole file per tile. The preview pane is the app's one preview box, and its playhead is the Inspector clock.

The Inspector is where clips get described. Its Library section shows the full metadata form for every media card on the canvas; a card that is not in the Library yet is filed the moment the user writes something. Scans are visible, cancellable runs, hashed in the separate media-worker process when it is available, with an in-page fallback that produces byte-identical digests.

## Words you need

| Term | Meaning |
| --- | --- |
| Item | One piece of media known by its content: a `LibraryItem` record with an id, a fingerprint, its locations, and its metadata (name, description, categories, tags, stars, colour, trim + speed). |
| Root | A directory the user added (`kind: "fs"`), or a virtual *canvas root* (`kind: "canvas"`, path `canvas://<canvasId>`) that holds clips sent over from one canvas. |
| Location | One place an item's bytes live: `{ rootId, relPath }` (always forward slashes) and, for canvas-sent disk files, an `absPath`. |
| Fingerprint | SHA-256 of the first 128 KB + the last 128 KB + the file size. Cheap to compute, identical for identical files. |
| Content-addressed id | `br_` + the first 16 hex characters of the fingerprint. The same bytes anywhere give the same id. |
| Sidecar manifest | The file `.broll-library.json` written into each disk root: the metadata of every item that lives in that root, keyed by id, so another machine adopts the tags. |
| Twin | A canvas card's Library item. The card remembers it as `data.libraryItemId`; the item is the twin. |
| Edit | An item's non-destructive `ClipEdit`: `inSec`, `outSec`, `speed`. The bytes never change; the preview and the export honour it. |
| Media kind | `video`, `image` or `audio`, decided from the file extension (`mediaKindOf`); one library holds all three. |
| Facet | A tag or a category. Categories are the `@word` axis, tags the `#word` axis. |
| Search grammar | In any Library search box: plain words match text, `@word` filters a category, `#word` filters a tag. |
| Offline (missing) | An item whose every known location vanished. Its metadata is kept; it is hidden unless "Show offline" is on. |
| Probe | A background job that opens a file once to learn its size, its duration and its picture. |
| Picture (`libposter:<id>`) | An item's stored 1280 px picture in the shared blob store: a video's poster frame, or a copy of an image. Its 480 px thumbnail is stored beside it (`thumb:libposter:<id>`). A sound file has none. |
| Thumbnail | The 480 px copy of a picture that a grid tile shows ([chapter 09](09-the-media-pipeline.md)). |
| Card media layer | The app's one way to draw a picture, a hover clip or a waveform (`CardMedia`, `CardPicture`, `cardMediaFrom` in `src/media/card/`). The Library grid and the Documents clip card draw through it. |
| Blob store | The app's IndexedDB store for bytes (the `posters` store of `broll-canvas`), addressed by string keys; the Library keeps its pictures and its media copies there. |
| Handle | A small record that says where bytes live (`{ src: "blob", key }`), never the bytes themselves. |
| Readiness | Whether a canvas card's media can be used: `isMediaReady` (a handle, its metadata read, not broken). The Library files only ready cards. |
| Seam | `src/state/libraryAccess.ts`: the interface core reads the Library through; empty by default, filled by the plugin. |
| Embed | The Library screen mounted inside another host: `mode: "docs"` (the Documents picker) or `mode: "canvas"` (the left dock panel). |
| MediaView | The app's one preview box. The Library's preview pane shows an item through it, never through its own `<video>`. |
| Inspector clock | `clocks.inspector`: the playhead of whatever the Inspector or the Library pane plays ([chapter 09](09-the-media-pipeline.md)). |
| Key surface | A table of key bindings the app's key router consults when the user is "in" that part of the screen ([chapter 16](16-shortcuts-tests-and-styling.md)). The preview pane is the `library.preview` surface. |
| Preview handle | `previewHandle.ts`: the module value through which the `library.preview` keys reach the mounted pane. |
| Run | A kernel run record with a status, progress and a cancel; a scan is one (`kind: "library.scan"`). |
| Media-worker | The separate Rust process the supervisor spawns; its `hashFile` task computes the same fingerprint as the page. |
| Bucket | The set of items chosen for "Export B-Rolls" (right-click → Add to export bucket). |

## How it works

### The shape of the plugin

```text
src/plugins/library/  (id + namespace: library)
 ├─ manifest.ts        what it contributes (tab 20, dock panel 20, Inspector section, settings card, 6 commands, docs)
 ├─ index.ts           activate(ctx): register everything, arm the keys, fill the seam, init the store; the disposer clears them
 ├─ libraryCore.ts     the pure brain: ids, kinds, mergeScan, dropRoot, manifests, the grammar, filters
 ├─ libraryFs.ts       the IO: walk, fingerprint, read/write manifests, pick a root, an item's playable src and handle
 ├─ libraryStorage.ts  the database broll-library (stores: items, roots)
 ├─ libraryStore.ts    the zustand store: init, scans as runs, probes, canvas roots, export, ingestExternal
 ├─ commands.ts        the eight library.* commands (list / get are the agent's door)
 ├─ keys.ts            the key tables: the library.preview surface, the tab's type-anywhere search
 ├─ previewHandle.ts   the mounted preview pane's handle (what the preview keys act on)
 ├─ canvasBridge.ts    canvas → Library (sendToLibrary)
 ├─ librarify.ts       canvas → Library for images and sound (librarifyNode; the same identity)
 ├─ canvasIn.ts        Library → canvas (addItemToCanvas, placeScreenshotNode, specOfItem)
 ├─ exporter.ts        Export B-Rolls
 ├─ LibraryView.tsx    the tab: Sidebar, EmbedHead, Toolbar, Grid, Card, ImageThumb, ChipEditor, takeScreenshot, typeIntoSearch
 ├─ ItemPreview.tsx    the preview pane (MediaView + trim/speed rows + the form)
 ├─ ItemMetaForm.tsx   the metadata form of one item
 ├─ InspectorLibraryMeta.tsx  the Inspector section (ItemMetaForm or DraftMetaForm)
 ├─ LibraryPanel.tsx   the left-dock panel (LibraryView in canvas-embed mode)
 ├─ settingsSection.tsx  Library hygiene
 ├─ AutoInput.tsx / StarRow.tsx / useItemSrc.ts / types.ts
 └─ docs/index.md      the plugin's page in the Docs Hub

core may not import any of it ──► src/state/libraryAccess.ts (the seam)
the data model is protocol   ──► src/kernel/protocol/libraryTypes.ts
pictures, hover, waveforms   ──► src/media/ (the card media layer, storePicture, MediaView — chapter 09)
```

`activate(ctx)` in [index.ts](../../src/plugins/library/index.ts) hands the context to the store (`configureLibrary`), adds the tab (`ctx.tabs.add`), arms the key tables (`armLibraryKeys(ctx.surfaces, tabId, typeIntoSearch)`), adds the dock panel (`ctx.sidebar.registerPanel`), the Inspector section (`ctx.inspector.registerSection` with `appliesTo: { dataTypes: ["media", "audio"] }`), the settings card (`ctx.settingsSections.add`), the commands (`registerLibraryCommands`), then fills the seam with `setLibraryAccess({ store, useItemSrc, EmbedView, takeScreenshot })` and starts the store's lazy `init()`. The disposer it returns disarms the keys and calls `setLibraryAccess(null)` and `configureLibrary(null)`; the host removes every registration it made. `tests/library.plugin.test.ts` drives this through the real host and proves that disabling takes every contribution away.

### The data model

The types live in [libraryTypes.ts](../../src/kernel/protocol/libraryTypes.ts) because core's seam and Documents need the item shape and a type import of the plugin would break the boundary. The plugin's [types.ts](../../src/plugins/library/types.ts) re-exports them.

```text
LibraryRoot      { id, kind?: "fs" | "canvas", projectId?, path, name, addedAt, lastScanAt?, ephemeral? }
LibraryLocation  { rootId, relPath, absPath? }
LibraryItem      { id: "br_…", hash, size, locations[], name, description, categories[], tags[],
                   stars 0–5, color | null, durationSec?, mediaKind?: video|image|audio,
                   origin? { prompt, projectId, projectName, model, createdAt },
                   width?, height?, posterKey?, mediaBlobKey?, edit?: ClipEdit,
                   addedAt, updatedAt, missing?, probeQueued? (transient) }
LibraryManifest  { schema: "broll-library", version: 1, updatedAt, items: { id → the portable fields } }
LibraryFilters   { query, mediaKind, showOffline, rootId, tags[], categories[], minStars, colors[], sort }
LibraryEmbed     { mode: "docs" | "canvas", onPick?, onDouble?, menuExtras? }
```

`mediaBlobKey` marks an item whose bytes live in the app's blob store (a generated clip, a screenshot). `posterKey` points at its picture there. Both are keys, never bytes: the Library stores handles, like the rest of the app.

### The plugin boundary and the seam

Core needs the Library in a handful of places. Rather than let them import the plugin, core owns [libraryAccess.ts](../../src/state/libraryAccess.ts):

```text
LibraryAccess
 ├─ present        false while the plugin is off (the UI hides Library doors)
 ├─ store          a bound zustand hook of LibraryStoreView:
 │                 items, roots, init(), updateItem(), purgeCanvasRoot(), retargetCanvasRoot(), pruneCanvasRoots()
 ├─ useItemSrc     an item's playable source (null when absent)
 ├─ EmbedView      the Library screen in embed mode (null when absent)
 └─ takeScreenshot the current frame of a clip into the Library (+ beside its card)

EMPTY = a REAL zustand store of no-ops  ──►  setLibraryAccess(impl) at activate / null at deactivate
libraryAccess()      the current seam (outside React)
useLibraryAccess()   the same, re-rendering when the plugin comes or goes
```

The empty default is a real store, not `null`, so every hook that subscribes to it always has something to subscribe to. The readers:

| Core reader | What it does through the seam |
| --- | --- |
| [controller.ts](../../src/state/controller.ts) | the `library` boot step (`init()`); on project enter, `pruneCanvasRoots`; on canvas delete, `purgeCanvasRoot` / `retargetCanvasRoot` |
| [DocsView.tsx](../../src/docs/DocsView.tsx) | clip cards read `items` / `roots` and draw the item through the card media layer (`cardMediaFrom` + `CardMedia`, the `docs.card` video slot); the picker mounts `EmbedView` in `mode: "docs"` (`onPick` → `docs.assignClip`); "the Library plugin is switched off" when `present` is false |
| [canvasBuilder.ts](../../src/docs/canvasBuilder.ts) | builds B-Roll canvases from items; awaits `init()` first because an agent may build before the tab ever mounted |
| [bridges.ts](../../src/commands/defs/bridges.ts), [docs.ts](../../src/commands/defs/docs.ts) | `docs.buildCanvases` inits the store; `docs.assignClip` refuses `NOT_AVAILABLE` when the plugin is off |
| [nodeEdits.ts](../../src/inspector/nodeEdits.ts) | `mirrorNameToLibrary` and `mirrorTagsToLibrary` write a renamed or re-tagged card's name / tags / categories into its twin (`updateItem`) |
| [tags.tsx](../../src/inspector/sections/tags.tsx) | tag and category suggestions come from the canvas and the Library's items |
| [Fullscreen.tsx](../../src/media/Fullscreen.tsx) | the screenshot key on a fullscreen library clip calls `takeScreenshot` |

The Documents clip card remounts when `present` flips (`key={lib.present ? "plugin" : "empty"}`): the empty `useItemSrc` calls no hooks while the plugin's calls one, and React forbids a changing hook count between renders.

`tests/library.plugin.test.ts` greps every file under `src/` and fails when anything outside `src/plugins/library/` imports the plugin; the one exception is the plugin registry [registerCore.ts](../../src/plugins/registerCore.ts), which lists it as a core plugin. The reverse direction is allowed: the plugin imports the app's media modules (`src/media/card/`, `pictures.ts`, `MediaView`) directly, as a core plugin may; its docs name this.

### The store

[libraryStore.ts](../../src/plugins/library/libraryStore.ts) is a zustand store. Components render from it and call in; the pure logic stays in `libraryCore.ts`, the IO in `libraryFs.ts`.

- **`init()`** is memoised: one in-flight promise whoever asks first (the boot step, a bridge, the tab). It loads `items` and `roots` from the database, clears every transient `probeQueued`, drops browser-demo roots (`ephemeral`, they cannot survive a reload), sets `ready`, and runs `migrateGalleryData` once (guarded by `localStorage["bcv:galleryMigrated"]`: an old `broll-gallery` database, if present, is adopted and deleted). A failed load clears the memo so the next caller retries. Boot reads zero media bytes: no URL warm-up, no probing.
- **`probeMissing()`** runs when the tab mounts, never at boot.
- **Scans**: `addDirectory` (pick a root, save it, scan), `rescanRoot`, `removeRoot` (drops the root and its exclusive items).
- **Writes**: `updateItem(id, patch)` stamps `updatedAt`, saves that one row, and schedules the sidecar write for every root the item touches (1.5 s debounce per root, desktop only, never for canvas roots).
- **Pictures**: `reprobe`, `posterMissing`, `regenerateThumbnails` (below).
- **Canvas roots**: `ingestExternal` (find or create `canvas://<id>` named `Canvas · <name>`, stamped with the active project), `purgeCanvasRoot`, `retargetCanvasRoot` (a safe canvas delete moves the root onto the surviving canvas or merges its locations), `pruneCanvasRoots` (on project enter, roots whose canvas is gone are purged; only this project's roots).
- **Hygiene**: `purgeOffline`, `regenerateThumbnails`, `resetLibrary`, `seedFake(n)`.
- **Export**: `toggleBucket`, `exportBrolls`, `exportManifests`.
- **View state**: `selectedId`, `editingId` (the item open in the preview pane), `hoveredId` (the hovered tile), the filters and `embedOwnsFilters`.

### Life of "Add directory" (a scan)

```text
user clicks Add directory
  │
  ├─ pickLibraryRoot()            desktop: the folder dialog; browser: showDirectoryPicker (session-only root)
  ├─ saveRoot(root)               the roots store
  └─ runScan(root)
       ├─ createRun({ kind: "library.scan", label: "scan <name>", projectId })   visible in Processes, cancellable
       ├─ safeTransition(run, "running")   the scan works at once (a run begins queued)
       ├─ useWorker = isTauri && kernel.workerHash !== false && client.available()
       ├─ on("worker.statusChanged") → setUnresponsive(run, state === "unresponsive")   only while riding the worker
       ├─ scanRoot(root, onProgress, { hashPath, cancelled, onHashFallback })
       │    ├─ walk the tree (skip dot-entries; keep VIDEO / IMAGE / AUDIO extensions; stat for size)
       │    ├─ for each file: cancelled()? → throw SCAN_CANCELLED
       │    │                 hashPath(abs, size)   the worker's hashFile
       │    │                 on failure → onHashFallback once → fingerprintPath(abs, size)   same digest, in the page
       │    └─ progress "N/M fingerprinted (worker)"   the marker drops once the fallback took over
       ├─ readRootManifest(root)   the sidecar, if the folder has one
       ├─ mergeScan(items, rootId, entries, manifest, now)   dedupe by id, adopt the manifest's metadata for new ids
       ├─ persist items, save the root with lastScanAt, write the sidecar back
       ├─ queueProbes()            pictures / sizes / durations for items that lack them
       └─ run → done | cancelled (partial results DISCARDED) | failed (no rethrow: the run + the Terminal line are the report)
```

`tests/libraryScanRun.test.ts` drives the real `runScan` with a mocked `scanRoot`: the worker lane, the flag off, the unresponsive flag, a failed scan, and a cancel that discards partials.

### The fingerprint, in two languages

```text
head = the first min(128 KB, size) bytes
tail = ONLY when size > 128 KB: the last 128 KB (it overlaps the head between 128 KB and 256 KB — the overlap is hashed, never deduped)
size = 8 bytes, big-endian, the CALLER's declared size (a stale stat still gives the same digest on both sides)
hash = SHA-256(head ‖ tail ‖ size)          id = "br_" + hash[0..16]
```

[libraryFs.ts](../../src/plugins/library/libraryFs.ts) (`fingerprintPath`, `fingerprintBlob`) and the media-worker's `hash_file` in [main.rs](../../src-tauri/workers/media-worker/src/main.rs) implement this byte for byte. Six digests are pinned as literals in both languages (five sizes around the 128 KB boundary plus a lying-size case); `tests/libraryFsFallback.test.ts` drives the real `fingerprintPath` through `scanRoot`'s fallback lane against the worker's literals. Change one side alone and a test goes red. Reading only the ends keeps scans fast on multi-gigabyte folders while encoded video still diverges immediately unless the files are identical.

### Pictures and probes

`queueProbes()` walks every item that is not missing, has no `posterKey` and is not already queued, and puts a job on `probeQueue`, an `IngestQueue(2)` (two decoders at a time; the rest wait, so five hundred files never freeze the page).

| Kind | When | The probe | What it stores |
| --- | --- | --- | --- |
| video | no `posterKey` | `probeAndPoster(src, "video")` | the 1280 poster under `libposter:<id>` + its 480 px thumbnail, through `storePicture({ …, replace: true })`; `durationSec`, `width`, `height` |
| image | no `posterKey` and no `width` | `probeAndPoster(src, "image")` | the image's 1280 picture under `libposter:<id>` + its thumbnail, through `storePicture`; `width`, `height` |
| audio | no `durationSec` | an `<audio preload="metadata">` element | `durationSec` only; a sound file has no picture |

Every picture goes through the app's one picture writer (`storePicture`, [chapter 09](09-the-media-pipeline.md)), with `replace`, so a re-probe re-primes the URL, makes the thumbnail again and makes the media scheduler forget every result built on the old picture. A failed probe is logged in the Terminal (`no preview for "…"` for a video, `no picture for "…"` for an image) and clears `probeQueued`, so the tile offers a **retry** instead of spinning for the session. Three doors lead out of a stuck tile:

- `reprobe(id)` — the tile's retry button: forget the picture (an image also forgets its size, because an image is probed only while its size is unknown) and probe again;
- `posterMissing(id)` — the tile's picture key names no bytes (the card media layer's `onPictureMissing`, called once per key): the blob is gone, make it again;
- `regenerateThumbnails()` — Settings → Library hygiene: forget the picture of every video and image item (not sound) and probe them all again at 1280 px, with their thumbnails.

An image item that has its size but no `posterKey` (its probe kept no picture) is not probed again on its own; its tile shows the file itself (`ImageThumb`) until Regenerate thumbnails makes its picture. Nothing re-probes every such image by itself: on a large library that would be a launch-time decode storm.

Blob-backed clips resolve their playable URL lazily through `useItemSrc` ([useItemSrc.ts](../../src/plugins/library/useItemSrc.ts)): `useLibraryPoster(mediaBlobKey)` asks `ctx.media.useUrl` when the plugin is live, the app's `useMediaUrl` otherwise, so React sees one hook either way. Disk locations resolve synchronously (`itemSrc` → `toMediaSrc`); browser-demo files become object URLs registered with the URL cache as foreign minters (`library.browserFile`). `itemHandle(item, roots)` gives the same bytes as a media handle (the blob clip first, else the first live disk location on the desktop, else the session URL), which the pane's waveform need uses.

### The pure brain: ids, kinds, the grammar, filters

[libraryCore.ts](../../src/plugins/library/libraryCore.ts) has no IO and no store.

- `VIDEO_EXTS` (mp4 mov webm mkv m4v avi), `IMAGE_EXTS` (png jpg jpeg webp gif bmp avif), `AUDIO_EXTS` (mp3 wav m4a aac ogg flac opus wma aiff); `isMediaFile`, `mediaKindOf`, `buildId`, `filenameStem`.
- `mergeScan(items, rootId, entries, manifest, now)`: drop this root's old locations; for every entry, the same id anywhere (this root, another root, a renamed copy) gains a location instead of a second item; a brand-new id adopts name, description, categories, tags, stars, colour, duration, size, edit and dates from the sidecar when the sidecar knows it, else takes the filename stem as its name; anything left with zero locations flips to `missing` and keeps its metadata.
- `dropRoot(items, rootId)`: removing a directory removes its exclusive items outright (no armies of offline ghosts); an item with a second home keeps it; an item whose bytes live in the app (`mediaBlobKey`) survives.
- `toManifest(items, rootId, now)` carries only the items that live in that root, with their `relPaths`; `parseManifest` refuses anything that is not `schema: "broll-library"`.
- `parseQuery("@product #pour golden")` → `{ categories: ["product"], tags: ["pour"], text: "golden" }`.
- `applyFilters(items, f)` in order: offline hidden unless `showOffline`; `mediaKind`; root; `minStars`; colours; every wanted tag (chips + `#` tokens); every wanted category (chips + `@` tokens); the text as a substring of name + description + tags + categories; then the sort (`added` newest first, `name`, `stars` then newest, `duration`).
- `collectFacets` (the chip rows), `absolutePath` (re-joins with `\` when the root path is a Windows path), `manifestPathFor`, `sanitizeFilename` (120 characters, illegal characters to spaces, `"clip"` when nothing is left), `upsertExternalItem` (a canvas-sent clip: identical bytes still dedupe).

`tests/library.test.ts` and `tests/library.characterization.test.ts` pin all of it: dedupe across two directories, missing-then-revived, the manifest round trip, the grammar, the sort, the filename rules.

### Sidecar manifests

Two copies of the metadata with different jobs: the database for instant start-up, the sidecar for portability. The sidecar is written into a disk root right after every scan, 1.5 s after the last metadata edit that touched an item in that root, and on "Export JSON" (`exportManifests`: every disk root on the desktop; one downloaded JSON in the browser). It is never written for a canvas root and never in the browser. A machine that scans the same folder with a fresh library reads the sidecar and adopts the name, tags, stars, colour and trim of every item it recognises by id. The manifest does not carry `mediaKind`, `origin`, `posterKey` or `mediaBlobKey`; a new machine re-derives the kind from the extension and probes its pictures again.

### The Library tab

[LibraryView.tsx](../../src/plugins/library/LibraryView.tsx) is one screen serving three hosts (the tab, the Documents picker, the dock panel); the differences ride `LibraryEmbedCtx` (`onPick`, `onDouble`, `menuExtras`) rather than three copies of the UI.

```text
┌ Sidebar ─────────────┬ lib-main ───────────────────────────────────┬ ItemPreview (double-click) ┐
│ [all][video][img][au]│ Toolbar: search · sort · ★ · colours · Clear · Export bucket (N)       │ name · ✕
│ Show offline         │ chips: @category … #tag …                    │ MediaView
│ Directories          │ Grid (justified masonry, windowed)           │ time · In · Out · speed · mute · wave · zoom
│  All directories  n  │   Card  Card  Card                            │ RangeDual (trim)   Speed slider
│  <root>  ↻  🗑     n  │   Card  Card  Card                            │ Take screenshot · Fullscreen · Copy image
│  Canvas · <name>  n  │                                               │ hints
│ + Add directory      │                                               │ ItemMetaForm (with the name)
│ Export JSON          │                                               │
└──────────────────────┴──────────────────────────────────────────────┴────────────────────────────┘
```

- **Sidebar**: the four kind buttons (everything / videos / images / audio, Phosphor icons), the "Show offline" chip, the directories with their counts and scan badges, rescan and remove per disk root, Add directory, Export JSON. Canvas roots of other projects are hidden.
- **Toolbar**: the search box (`AutoInput` in token mode: suggestions follow the token being typed, `@` → categories, `#` → tags, else names), the sort, the minimum-stars row, the colour dots, Clear, and the **Export bucket (N)** button; a second row of facet chips.
- **Grid**: a justified masonry. The tile slider (`SizeCtl`) sets density; the real column width consumes the container edge to edge; only tiles inside the viewport ± 900 px render. The layout is pure arithmetic, so five thousand seeded items scroll. Each tile is told its long edge (from the masonry cell) and its priority (`visible` inside the scroll window, `near` in the overscan).
- **Card** (`React.memo`, subscribing to per-item booleans so one hover never re-renders the grid). A video or an image with a stored picture draws through the card media layer: `CardMedia` with a source built by `cardMediaFrom` (the item's `posterKey`, or an image's stored bytes; never the original file), `zoomAware={false}`, the tile's priority, an owner of its own per mounted tile (`library.card:<id>:<useId()>`, because the Library tab and the canvas dock's embed can show the same item at once) and a **controlled** hover. The tile picks its tier from its own size (the 480 px thumbnail; the 1280 only on a very large tile), shows the picture only once it has decoded, and on hover plays the clip over the kept picture in the `library.hover` video slot, revealed on its first frame (`useItemSrc` resolves the clip only while the tile is hovered). A tile with no picture key shows, over its colour, "missing" for an offline item, a spinner while a probe is queued, else the **retry** button. An image with no stored picture yet shows the file itself (`ImageThumb`). A sound file is a wide dark **audio tile** with the waveform mark, decorative bars and its duration. Badges: the colour dot, the duration, `✂` when an edit is stored, `×N` when the same file exists in N places, the bucket mark, the star row. Right-click: Add to / Remove from export bucket, Open in editor, plus the embed's extras.
- **Type anywhere**: on the Library tab, a printable key outside a text field lands in the search box (`typeIntoSearch`). It is a binding on the tab's key root (`typeaheadBinding` on `tab:library`), so the key router gives it only to the Library tab; it answers nothing while a preview pane is open, so the pane keeps its keys.
- **Filters and embeds**: an embed opens fresh (the Documents picker sets `mediaKind: "video"`, the canvas panel `"image"`, both clear the query, the root and the offline flag) and marks `embedOwnsFilters`; the tab resets the kind and the query on mount when an embed set them last, so a directory of videos never shows "Nothing matches" under an "images only" filter left behind.

### Life of "double-click a card" (the preview pane)

[ItemPreview.tsx](../../src/plugins/library/ItemPreview.tsx) opens for `editingId` in the tab and in the Documents embed (the canvas panel has no pane: a double-click there adds the item to the canvas).

1. `nodeLikeOf(item, src, isVideo)` builds an asset-like node from the item: the blob key or the resolved source as an ephemeral path, the picture, the size, the duration, and `trim` / `speed` from `item.edit`. **MediaView** shows that node with `surface="library.preview"`, so the trim window, the speed and the live override are the canvas's own code paths. The pane yields its decoder to the fullscreen viewer (`yieldSlot={fsOpen}`).
2. The pane passes `clock="inspector"`, so its video drives the Inspector clock (the newest driver wins: the canvas Inspector's video goes quiet while the pane plays). The time readout and the trim range's playhead marker are written from that clock straight to the DOM (`useClockDom`; `RangeDual`'s `playhead` is `{ clock, sourceId }`), and a click on the range asks the video to seek (`clocks.inspector.requestSeek(sec, "library")`) — no React render per frame.
3. `MediaView.onDuration` writes `durationSec` into the item (`updateItem`) when the probe never ran or disagrees by more than 50 ms, so an item whose length was unknown does not show "Out 0:00".
4. The transport row: time / In / Out / speed, the mute toggle, the on-demand waveform (a `peaks` need on `itemHandle(item)` with `allowInPageDecode: true`: the pane may decode the clip in the page once, and the waveform is stored for every later look), zoom in / out / fit, and Reset trim & speed when an edit is stored.
5. `RangeDual` (the Inspector's trim range) and `SliderRow` (the Inspector's snapping log-scale speed slider) drive the pane. `onInput` writes the LIVE value into `useLiveEdit` under the item id (the preview follows); `onCommit` dispatches **`library.setItemEdit { itemId, inSec, outSec, speed }`** once per gesture and then clears the live value. The whole clip at 1× clears the stored edit.
6. Keys: the pane is the `library.preview` key surface (the `<aside data-surface="library.preview">`; its table is `previewBindings()` in [keys.ts](../../src/plugins/library/keys.ts)). It takes the keys when it opens (a double-click opened it, and the pane calls `ctx.surfaces.activate` as it mounts) and keeps them until another panel is clicked; a dialog or the fullscreen viewer on top owns them first. The pane sets its handle on mount (`setPreviewHandle`, [previewHandle.ts](../../src/plugins/library/previewHandle.ts)) and every binding acts on it, answering null (the key is not consumed) when no pane is mounted: Esc leaves a text field, else closes the pane; Ctrl+C copies an image item; `editor.playPause` (Ctrl+Space), `editor.restart` (Ctrl+Shift+Space), `editor.screenshot` (Shift+S); `editor.seekBackFrames` / `seekFwdFrames` (three frames) and `editor.seekBack5s` / `seekFwd5s`; Ctrl+A / Ctrl+D pull In / Out inward and with Shift push them outward by 50 ms. A held nudge moves the live value on every repeat and lands ONE commit 350 ms after the last press; a pending commit flushes when the pane unmounts, and an abandoned gesture never outlives it.
7. Under the transport: **Take screenshot** (video), **Fullscreen** (the app's fullscreen slot with `libraryItemId`, so the screenshot key works there too), **Copy image** (image), the hints line, then `ItemMetaForm` with the name row.

The pane's width is remembered under `inspectorW["lib-editor"]` and follows the clip's aspect by default.

### The metadata form

[ItemMetaForm.tsx](../../src/plugins/library/ItemMetaForm.tsx) is one form for one item, shared by the pane and the Inspector: name (optional row), description, categories and tags (`ChipEditor`: an `AutoInput` with the facet pool as suggestions, chips with ✕, quick-add chips from the pool), stars (`StarRow`: click the current value to clear), the colour label (eight dots; click the lit one to clear), then the facts: the provenance block when `origin` has a prompt, project or model; the id with a copy button; the size; the dimensions and duration; a collapsible list of locations with copy-path buttons. Every write is `run("library.setItemMeta", { itemId, patch })`. The name and the description are typed locally and committed on blur or Enter, never per keystroke.

### The canvas embed of the Library panel

[LibraryPanel.tsx](../../src/plugins/library/LibraryPanel.tsx) mounts `LibraryView` in `mode: "canvas"`: a double-click dispatches `library.addItemToCanvas`; the right-click menu adds "Add to canvas" and, for an image, the three frame doors (START frame, END frame, ingredient of the selected generators → `library.assignItemFrame`).

In canvas-embed mode the view draws its own head, **`EmbedHead`**: the title, the search box, and three kind toggles (videos / images / audio). A pressed toggle clicked again means everything; there is no "all" button. The inner directory `Sidebar` is not mounted at all in that mode (roots are picked in the Library tab), the `Toolbar` takes `search={false}`, and the dock hides its generic head for this one panel through the attribute the dock already stamps: `.dock-panel[data-panel="library"] .dock-panel-head { display: none; }` in [styles.css](../../src/styles.css). A test pins the head, the three toggles and the hidden generic head (see "Where it lives"). The dock's open panel is what `libOpen.canvas` derives from in the app store, so the Inspector's yield rule and the Library shortcuts read one truth.

### The canvas bridge, both directions

```text
canvas ──► Library                                   Library ──► canvas
 library.sendNodeToLibrary { nodeId }                 library.addItemToCanvas { itemId }
   kind = mediaTypeOf(node)  (from the MANIFEST)        an asset card through createNode("asset") at the screen
   isMediaReady(node) or NOT_READY                       centre: kind by mediaKind, data.libraryItemId = the twin,
   image / audio → librarifyNode(node)                   path (absolute, via the roots) / blobKey / posterKey —
   video → sendToLibrary(nodeId)                         ready by its facts from birth (no needsProbe)
   the card gets data.libraryItemId (no snapshot)      library.assignItemFrame { itemId, slot }
                                                          an IMAGE item as first / last frame or ingredient of the
 takeScreenshot(item, video)                              selected video generators (assignFrameFromSpec)
   → ingestExternal (a libmedia: copy, category         library.screenshotToCanvas { itemId, sourceItemId, … }
     "screenshot") → library.screenshotToCanvas          an image card in the row right of its source card
```

### Life of "Send to Library"

1. The user right-clicks a ready video, image or audio card (or the Inspector's Library section commits a draft; see below). `library.sendNodeToLibrary { nodeId }` runs.
2. The handler asks the node-type manifest what the card outputs: `mediaTypeOf(node)` reads the first non-system out port and resolves it against `data.kind`. `null` means "not a media card" → `UNSUPPORTED_NODE`. It never compares a type id.
3. The card's media must be usable: `isMediaReady(node)` — it names its bytes, its metadata has been read (no `needsProbe`), it is not `unreadable` — else `NOT_READY`. No status word is read. An image or a sound card goes to `librarifyNode` (`NOT_READY` when its stored bytes are gone); a video card goes to `sendToLibrary`. Any ready video card with bytes qualifies, including a card that mirrors another card's media.
4. `sendToLibrary` ([canvasBridge.ts](../../src/plugins/library/canvasBridge.ts)) decides by the card's DATA, never its type, and checks `isMediaReady` again itself. `blobKey` → read the stored record once, `fingerprintBlob`, and pass the SAME `mediaBlobKey` / `posterKey` the card uses (nothing is copied; the `relKey` is the blob key). `path` on the desktop → `statFile` + `fingerprintPath`, `relKey` = the path with forward slashes, `absPath` kept. A browser-demo or session file → fetch the bytes (they exist only as a session URL), fingerprint, and hand a `mediaBlob` copy under `sent/<hash16>`; this is the one named copy.
5. `ingestExternal` finds or creates the canvas root `canvas://<canvasId>` named `Canvas · <canvasName>`, upserts by id (`upsertExternalItem`: identical bytes anywhere still dedupe, a canvas clip matching a scanned file merges into the same item), points the item at the keys, and saves. A session file's bytes are copied under `libmedia:<id>` (primed with `replace`); the card's poster key is passed as a reference. An entry that hands a poster blob instead of a key has it written through `storePicture` under `libposter:<id>`.
6. The card learns its twin: `updateNodeData(nodeId, { libraryItemId })`, a write that takes no snapshot. A toast confirms.

`librarifyNode` ([librarify.ts](../../src/plugins/library/librarify.ts)) does the same for images and sound: it returns the existing twin at once, fingerprints the stored bytes (refusing to mint an item that points at nothing), stamps the kind, and records provenance in `origin` (the prompt from the generator card that made it, the project). The bytes it read back warm their URL: an image with no poster of its own goes through `storePicture` (its bytes are its picture, so it gets a thumbnail); anything else is only primed. Both doors compute the same identity, so one clip is one `br_…` item whichever door opened it; `tests/mediaPlane.test.ts` pins that.

### Life of "Add to canvas"

`addItemToCanvas(item)` in [canvasIn.ts](../../src/plugins/library/canvasIn.ts) resolves the item's absolute path by walking its locations against the roots (`specOfItem`), finds the screen centre in flow coordinates and cascades clear of existing cards, and builds the card through `createNode("asset", …)`: `kind` from `mediaKind`, `libraryItemId`, `name`, `path`, `blobKey`, `posterKey`, dimensions and duration. Its box is the media card manifest's size rule (it switches on the kind and the pixel size — the same box a dropped file of that shape gets; a sound item is the 300 × 150 sound card), never a size of the Library's own. The card is born with its handle and its facts and no `needsProbe`, so it is ready by the facts from birth and skips the ingest queue; no status word is written. It takes ONE snapshot, the new card is selected, everything else is deselected, and the command answers `{ nodeId }`.

`placeScreenshotNode` builds the image card through `createNode` too, finds the source card by `libraryItemId`, scans the band of cards level with it, and places the image in the next free slot to the right (never a stack). It answers `null` when the clip is not on the open canvas, and the screenshot stays in the Library.

### The Inspector's Library section

[InspectorLibraryMeta.tsx](../../src/plugins/library/InspectorLibraryMeta.tsx) registers as `library-meta` on the Details tab for every media and audio card (`appliesTo.dataTypes`, decided from the manifest through `mediaTypeOf`; the panel never checks a type). It reads the card through the graph index (`useNodeContent`: type and data only, so a drag frame never re-renders the form).

```text
LibraryMetaSection({ nodeId })
 ├─ the card has a twin in the store   → <ItemMetaForm item />      writes: library.setItemMeta
 ├─ isDisplayable(node) is false       → "The Library takes finished media — this one is not ready yet."
 │                                       (its media is not ready: no bytes, still being read, or unreadable)
 └─ otherwise                          → <DraftMetaForm nodeId />
        the SAME form on a local draft; the FIRST commit (a description, a chip, a star, a colour)
        runs library.sendNodeToLibrary { nodeId }, reads the new libraryItemId off the card,
        then library.setItemMeta { itemId, patch: the whole draft }
```

The user never meets a "Send to Library" hurdle before describing a clip: writing anything files it under this canvas. The section shows "Filing it into the Library…" while the two commands run and refuses re-entry until they finish.

Two mirrors keep a card and its twin in step from the other side. `node.rename` (in [inspector.ts](../../src/commands/defs/inspector.ts)) calls `mirrorNameToLibrary`; `node.setTags` writes `data.tags[]` / `data.categories[]` on the card and calls `mirrorTagsToLibrary`. Both look up `data.libraryItemId` and `updateItem` through the seam; with the plugin off they are no-ops.

### The commands

Registered in [commands.ts](../../src/plugins/library/commands.ts) through `ctx.commands.register`; the namespace is `library`. Every handler awaits `init()` first (`requireItem`), because an agent may dispatch before any Library screen mounted.

| Command | Params | Undo | Available | Agent | What it does |
| --- | --- | --- | --- | --- | --- |
| `library.list` | `query?`, `mediaKind?`, `rootId?`, `tags?`, `categories?`, `minStars?`, `includeMissing?` (default true), `sort?`, `limit?` (≤ 500), `offset?` | none | always | yes | The items as `itemView`s (facts, words, trim, the first disk path, the root ids, the origin; never a handle) filtered by `applyFilters` with the grid's grammar, paged, plus the roots. |
| `library.get` | `itemId` | none | always | yes | One `itemView` plus every absolute disk path; `NOT_FOUND` for an unknown id. |
| `library.addItemToCanvas` | `itemId` | internal | canvasOpen | yes | An asset card at the screen centre with the media card's declared box, ready by its facts, remembering its twin. Answers `{ nodeId }`. |
| `library.assignItemFrame` | `itemId`, `slot: first \| last \| ingredient` | internal | canvasOpen | yes | An IMAGE item as a frame or ingredient of every selected video generator (`UNSUPPORTED_ITEM` for a video; `NO_SELECTION` without generators). |
| `library.screenshotToCanvas` | `itemId`, `sourceItemId`, `name`, `width`, `height` | internal | canvasOpen | no | Places an ingested screenshot right of its source card; `nodeId: null` when the clip is not on this canvas. UI-only. |
| `library.sendNodeToLibrary` | `nodeId` | none | canvasOpen | yes | Files a ready video / image / audio card (`isMediaReady`, else `NOT_READY`) under `Canvas · <name>`; one identity per bytes whichever door. |
| `library.setItemEdit` | `itemId`, `inSec`, `outSec`, `speed?` (default 1) | none | always | yes | The trim window and speed of ONE video item; Out clamps to the known length; Out ≤ In is `BAD_PARAMS`; an image is `UNSUPPORTED_ITEM`; the whole clip at 1× clears the edit. Answers the stored edit or `null`. |
| `library.setItemMeta` | `itemId`, `patch` (strict partial: `name`, `description`, `categories`, `tags`, `stars`, `color`) | none | always | yes | Only the given fields change; lists are trimmed and deduplicated; an empty patch writes nothing; an unknown field, `stars: 7` or `color: "mauve"` is `BAD_PARAMS`. |

The two data commands are `undo: "none"` because the Library keeps no history; `tests/library.plugin.test.ts` pins their behaviour on a seeded store, and NOT_READY for a card still being read, an unreadable card and a card with no bytes. The catalog row for each is in [command-catalog.md](../../docs/handbook/command-catalog.md).

### Export B-Rolls

The bucket is the export set. `exportBrolls` picks a folder (`pickExportFolder`; the browser downloads instead) and runs [exporter.ts](../../src/plugins/library/exporter.ts) over the bucket, one item at a time, with progress on the button:

- an item with a real edit (speed ≠ 1, or In / Out inside the clip) is **rendered** in real time: an offscreen `<video>` (holding the `export` video slot, released in a `finally`) plays from In to Out at the stored speed, painted onto a canvas whose `captureStream(30)` plus the element's audio (routed through an `AudioContext`, nothing reaches the speakers) is recorded by `MediaRecorder` into a `.webm`;
- a blob-backed item with no edit writes its stored bytes as `.webm`;
- a disk item with no edit is **byte-copied** (`copyFile`) under its library name and original extension.

Names are `sanitizeFilename(item.name)`, made unique with `-2`, `-3`. A failure counts and moves on; the result is `{ exported, failed }`.

### The database and the factory reset

[libraryStorage.ts](../../src/plugins/library/libraryStorage.ts) opens `broll-library` (version 1, stores `items` and `roots`) itself, memoises the connection and registers a closer (`registerDbCloser`). The name is in `APP_DATABASES` ([databases.ts](../../src/kernel/services/databases.ts)), so the Settings factory reset closes it first and then deletes it; a delete that IndexedDB reports as *blocked* is reported as such, never mistaken for done. Pictures and media copies do not live there: they go to the shared blob store under `libposter:<id>` (with its `thumb:libposter:<id>`) and `libmedia:<id>`, and library items are what keeps those keys alive.

The SDK door for a plugin database is `ctx.databases.open(name, { version, stores })` ([pluginDb.ts](../../src/kernel/services/pluginDb.ts)): the host refuses any name other than `broll-<pluginId>` or `broll-<pluginId>-<something>` (one plugin never opens another's data), registers the database with the reset list (`registerAppDatabase`), and closes it on deactivate, even an open that finishes after the plugin deactivated. The Library's own store keeps its direct `openDB`; the door is built, tested (`tests/sdkGaps.test.ts`) and there for the next plugin.

## Decisions

### Identity and data

| Decision | Why | What we rejected |
| --- | --- | --- |
| An item's id is `br_` + 16 hex of a fingerprint of its BYTES. | A rename, a move, a cloud round trip or a re-download keeps the item; two identical files anywhere are one item with two locations, which is exactly what a B-roll catalogue wants. | Path-based ids (every move loses the tags); a random id per file (duplicates everywhere). |
| The fingerprint reads only the first and last 128 KB plus the size. | A scan of a multi-gigabyte folder must not read every byte; encoded video diverges at once unless the files are identical, so head + tail + size is unique in practice. | Hashing whole files (minutes per folder). |
| The tail overlaps the head between 128 KB and 256 KB and is empty at or under 128 KB; the declared size is encoded even when the file is shorter. | Two implementations must agree on every edge; the rule is written once and pinned by fixtures in both languages. | "Deduping" the overlap or zero-padding short reads (each side would guess differently). |
| Files are catalogued where they are; the Library writes nothing inside a root except the sidecar. | The user's folder layout is theirs; "Remove directory" is then safe (files stay on disk). | Importing files into an app-owned folder. |
| Metadata lives twice: the `broll-library` database and a sidecar manifest per disk root. | The database makes start-up instant; the sidecar makes a folder portable to another machine or program. | One copy only (either slow start-up or no portability). |
| The sidecar is written after every scan and 1.5 s after the last edit that touched the root, never for canvas roots and never in the browser. | Typing a description must not hammer the disk; a canvas root has no folder; the browser cannot write. | A write per keystroke. |
| A vanished file flips its item to `missing` and keeps every field. | Tags, stars and a trim are work; a file that reappears (or moved) revives with all of it. | Deleting the item on the first rescan that misses it. |
| Removing a directory removes its exclusive items outright; app-owned items (`mediaBlobKey`) survive. | Armies of "file offline" ghosts after a removed directory were noise; a generated clip's bytes are still in the app. | Keeping every stranded item as offline. |
| A new id adopts the sidecar's metadata; an id the library already knows keeps its own. | First sighting wins: the library is the authority once an item exists, the sidecar seeds unknown ones. | Overwriting known items from a second root's sidecar. |
| The sidecar carries the portable fields only (name, description, facets, stars, colour, duration, size, edit, dates); not `mediaKind`, `origin`, `posterKey`, `mediaBlobKey`. | Kinds are re-derived from the extension, pictures re-probed, keys are local to one app's blob store. | Serialising local keys into a portable file. |
| One library holds videos, images and audio; the kind is decided from the extension. | Frames, ingredients, B-roll and sound all feed one canvas; one catalogue with a kind filter beats three. | A separate image gallery (`migrateGalleryData` folds one into the Library and deletes its database). |
| The trim and speed of an item are non-destructive metadata (`edit`) that the preview and the export honour. | Stored bytes never change (I16); a trim is a decision, not a new file. | Writing trimmed files. |
| The whole clip at 1× is stored as NO edit. | The `✂` badge and the export's render path mean "something was changed"; a no-op edit must not look like one. | Storing `{ 0, duration, 1 }`. |
| A canvas root is a virtual `LibraryRoot` (`canvas://<id>`, `Canvas · <name>`) stamped with its project. | Clips sent from a canvas need a home the sidebar can show and the project switch can prune. | Filing canvas clips under a real folder. |
| The controller calls `prune` / `retarget` / `purge` at the exact moments a canvas is deleted or a project entered; the Library subscribes to no hub event. | Those are the only moments a canvas root can rot, and both are explicit calls; a `canvas.changed` listener would fire on every content change for zero work. | Subscribing the store to the hub. |
| A safe canvas delete retargets the root onto the surviving canvas (or merges its locations into that canvas's root). | The clips move with the cards; their Library twins must follow. | Purging on every delete. |
| A screenshot is a fresh item with a random `s…` fingerprint and a `libmedia:` copy, in category `screenshot`. | Two screenshots of the same frame are two decisions; its bytes exist nowhere else, so a copy is the truth. | Deduping screenshots by content. |

### The boundary

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Library is a core plugin (`src/plugins/library/`, id + namespace `library`) registered in `registerCore.ts`, activated at boot. | A tab, a panel, a section, key tables and six commands are exactly what the plugin host exists for; disabling it must remove them all. | A core slice with its registrations spread over the shell. |
| Nothing in `src/` outside the folder imports it; a test greps for it; the plugin registry is the one exception. | A boundary that is not tested rots in a week. | Trusting reviewers. |
| Core reaches the Library through a seam core owns, with an EMPTY default that is a real store of no-ops. | Documents, the mirrors, the fullscreen viewer and the controller genuinely need it; an empty store degrades to nothing instead of throwing when the plugin is off, and hooks always have something to subscribe to. | A command round trip for every read; dynamic imports (still an import); leaving Documents coupled. |
| The data model is protocol (`kernel/protocol/libraryTypes.ts`); the plugin re-exports it. | The seam and Documents need the item shape; a type import of the plugin would trip the gate; the manifest format is a documented contract anyway. | Duplicating the shape in the seam. |
| The seam's readers are named: the controller, DocsView, canvasBuilder, the docs commands, the two Inspector mirrors, the tags suggestions, the fullscreen viewer. | Every reader is a place the plugin's absence must be harmless; the list is the checklist. | Letting any core file reach for it. |
| The Documents clip card remounts when the plugin comes or goes. | The empty seam's `useItemSrc` calls no hooks while the plugin's calls one; React unmounts a tree whose hook count changes. | Giving the empty seam the plugin's hook shape (couples core to the plugin forever). |
| The plugin still touches the command bus, the event hub, the run registry, the databases list, the URL cache, the app's `posterUrls` and the card media layer directly, and reads the projects store rather than `ctx.project`; its docs say so. | The citizenship claim must not overstate; the Studio is the reference for a plugin on the public context alone. | Re-plumbing every singleton through ctx at once (churn without a behaviour). |
| `library.*` keep their names as plugin commands. | Saved recipes and agents know them; the namespace IS `library`. | `libraryPlugin.*`. |
| A card's `tags` / `categories` file with it (`facetsOfCard` on every `ExternalEntry`; `upsertExternalItem` unions them into an existing item) | a card tagged before it was sent arrived in the Library bare — `mirrorTagsToLibrary` covers only a card that already has a twin (the owner's MCP test: four tagged B-rolls, a `#broll` search found none) | tagging after filing only; the Library re-reading the canvas |
| `library.list` / `library.get` are the agent's door, over the grid's own `applyFilters`, answering facts and words but never a handle; the seam carries `itemHandle(item)` for the Studio's `library:<itemId>` clips. | `docs.assignClip`, `library.setItemMeta` and the Studio take an item id that nothing could discover before (the owner's MCP test); one filter grammar for the grid and the agent; bytes stay inside the app. | A second search grammar; exposing paths and handles in every row; the Studio importing the plugin. |
| The Library keeps no undo history; its data commands are `undo: "none"`. | The store writes straight through; wrapping it in canvas undo would put Library metadata into a canvas snapshot it does not belong to. | Pretending the writes are undoable. |

### Scans and hashing

| Decision | Why | What we rejected |
| --- | --- | --- |
| A scan is a visible, cancellable kernel run (`library.scan`), stamped with the project, moved to running as soon as it is created. | Processes shows it with progress and a ✕; the History tail records it; a scan does its work at once, so it never sits in "queued". | A silent loop with a sidebar badge only. |
| Files are hashed in the media-worker process behind `kernel.workerHash` (default on), with a per-file in-page fallback. | Hashing off the page keeps the picture smooth on huge folders; the fallback keeps browser mode and a crashed worker working (I1). | Failing the scan on worker loss; page-only hashing. |
| The worker and the page produce byte-identical digests, pinned by six fixtures in both languages. | A mid-scan fallback must be invisible in the data; the same file must never get two ids. | Trusting two implementations to agree. |
| A scan that fell back to the page still ends `done`; `interrupted` is reserved for runs a closed app left behind. | The scan completed with correct digests; calling it interrupted would lie to the History tail. | Ending fallen-back scans as `interrupted`. |
| The run's OWNER wears the worker's heartbeat verdict: `runScan` subscribes to `worker.statusChanged` and sets the `unresponsive` FLAG on its own run; the flag is never a status. | The worker wiring cannot know which runs ride the worker; the statuses stay a fixed set. | Flagging every active run from the wiring. |
| Cancel discards partial results. | Half a merge would flip the un-hashed rest of the root to `missing`; honest is "nothing changed". | Merging what was hashed so far. |
| A failed scan reports through the run and a Terminal line, never a rethrow. | Every caller is fire-and-forget; a rethrow would only be an unhandled rejection. | Throwing from `runScan`. |
| The fallback warning is logged ONCE per scan. | A dead worker fails every remaining file; one line says it. | A line per file. |
| Scans create runs directly on the registry singleton (`createRun` / `safeTransition`). | A plugin run handle cannot reach every transition the scan needs (`cancelled`, the unresponsive flag). | Threading a handle through `scanRoot`. |

### Pictures, probes and URLs

| Decision | Why | What we rejected |
| --- | --- | --- |
| Probes run through an `IngestQueue(2)`. | Decoders are expensive; two at a time keeps the page responsive while tiles fill in as results land. | Probing everything at once. |
| Nothing is probed at boot; `probeMissing` runs when the tab mounts. | Boot reads zero media bytes; the Library tab is where pictures are looked at. | Warming every clip at start-up. |
| Every probe writes its picture through the one picture writer (`storePicture`, `replace`): the 1280 under `libposter:<id>` plus its 480 px thumbnail. | One set of rules with the canvas: the thumbnail exists, a re-probe re-primes the URL, makes the thumbnail again and makes the media scheduler forget every result built on the old picture. | The Library's own `setPoster` + prime (a stale thumbnail and a dead URL after a Retry). |
| An image item's probe keeps its picture (`libposter:<id>` + thumbnail), and an image is probed only while its size is unknown. | The probe decodes the image anyway; a grid tile then shows a 480 px thumbnail instead of decoding the whole file. | Decoding every full-size image per tile. |
| An image with a size but no stored picture shows the file itself; Regenerate thumbnails gives it a picture. | Such items keep a picture with no launch cost. | Re-probing every such image at launch (a decode storm on large libraries); dropping the fallback (those disk images would turn into colour tiles). |
| A failed probe clears `probeQueued`, logs in the Terminal, and the tile offers a retry. | A spinner for the whole session told the user nothing and hid the cause. | An endless spinner. |
| A picture key whose bytes are gone is re-probed on sight (`posterMissing`, through the card media layer's `onPictureMissing`, once per key). | The tile asked for its picture and the store had nothing; making it again is the only honest answer. | Showing a broken image; a poster-URL effect per tile. |
| Retry, a lost picture and Regenerate thumbnails forget an image's size along with its picture. | An image is probed only while its size is unknown, so keeping the size would skip the probe and the picture would never be made again. | Keeping the size. |
| "Regenerate thumbnails" makes the picture of every video and image item again, at 1280 px, with its thumbnail. | A library whose pictures are missing or smaller than 1280 px catches up with one button. | Re-scanning to refresh pictures; a migration. |
| Pictures live in the shared blob store under `libposter:<id>` (and its `thumb:`); media copies under `libmedia:<id>`; the Library's database holds only items and roots. | One blob store, one reset list, one URL cache, one thumbnail index. | A second blob store inside `broll-library`. |
| Blob-backed items resolve their playable URL lazily through the SDK's media hook (`useItemSrc`). | The first tile or pane that needs a URL asks for it; the app's own components use the same hook, so React sees one hook shape. | Warming every clip URL at boot. |
| An audio item probes only its duration through an `<audio>` element and has no picture. | Sound has no picture; the tile draws the waveform mark. | Rendering a waveform picture at scan time. |

### The screens

| Decision | Why | What we rejected |
| --- | --- | --- |
| One `LibraryView` serves the tab, the Documents picker and the dock panel; differences ride `LibraryEmbedCtx`. | Three copies of the grid would drift. | A picker component of its own. |
| A grid tile draws through the card media layer (`CardMedia` with `cardMediaFrom`): the stored picture at the tile's own tier, decoded before it shows, the hover clip over it. | One picture pipeline for every surface; a 1280 poster per tile was the decode cost of a large grid; a hover never blanks. | An `<img>` of the 1280 per tile; a hover `<video>` of the Library's own. |
| A tile's tier comes from its own long edge (the masonry cell) with the zoom fixed at 1; a very large tile legitimately reaches the 1280. | The tile's size is the only thing that decides how many pixels it needs. | A constant edge for every tile. |
| A tile's priority comes from the grid window: `visible` inside the viewport, `near` in the 900 px overscan. | The media scheduler makes the pictures on screen first. | One priority for every tile. |
| Every mounted tile has its own scheduler owner (`library.card:<id>:<useId()>`). | The Library tab and the canvas dock's embed can show the same item; one owner's declare would replace the other's. | The item id as the owner. |
| The hover is CONTROLLED by the Library (`hoveredId`), not the canvas's hover intent, and plays in the `library.hover` slot; the clip resolves only while the tile is hovered. | The canvas's hover intent and slot belong to the canvas; a grid of a thousand tiles must not hold a thousand decoders or URLs. | Sharing the canvas hover; preloading hover clips. |
| The hover clip is revealed on its first decoded frame over the kept picture. | The tile never blinks to an empty frame between the picture and the video. | Swapping the picture for the video when it starts loading. |
| The preview pane is MediaView + the Inspector's trim range and speed slider, committing per gesture through `library.setItemEdit`. | One preview box everywhere (I17); the trim, the speed and the live override are the canvas's code paths; every control is a command (I18); one gesture = one commit (I19). | A Library-only editor with its own `<video>` and timeline. |
| The pane yields its decoder to the fullscreen viewer. | One decoder app-wide (I17). | Two `<video>`s of the same clip. |
| The pane's video drives the Inspector clock; the readout and the range's marker are drawn from it; a range click is `requestSeek(sec, "library")`. | No React render per frame in the pane; the newest driver wins, so the pane and the canvas Inspector never fight over one playhead. | A playhead store written per frame. |
| The pane's waveform is a stored `peaks` need that may decode the clip in the page once. | The pane is where a clip is opened; the answer is kept, so the next look reads 2.5 KB. | Decoding on every open; a per-URL memory cache. |
| The pane learns an unknown clip length from the decoder (`updateItem`). | An item whose probe never ran showed Out 0:00 and every commit failed. | Requiring a probe before editing. |
| The pane's keys are the `library.preview` key surface (pure tables in `keys.ts`) acting on a module handle (`previewHandle.ts`); the pane claims the keys when a double-click opens it. | One key owner per event: the pane owns its keys after the double-click, and a modal above it owns them first; a binding with no pane answers null and the key goes on. | Window capture listeners that checked the palette and the fullscreen viewer by hand; a store for the handle (nothing renders from it). |
| Held Ctrl+A / Ctrl+D nudges move the live value per repeat and commit once, 350 ms after the last press; a pending commit flushes on unmount. | A held key would otherwise write the store and an action-log row per repeat. | A command per repeat. |
| The pane has a mute toggle. | The speed slider owns the keyboard, not the audio. | Dropping mute because "the slider has the keyboard". |
| The pane's keys are Esc, Ctrl+C, the `editor.*` transport keys and Ctrl+A/D; speed has no key nudges. | The speed slider has arrow keys; the rest are documented shortcuts the user has. | A keymap entry per speed nudge. |
| The grid is a justified masonry that renders only the viewport ± 900 px; layout is pure arithmetic. | Five thousand items must scroll; the column width consumes the container edge to edge at every slider value. | A CSS grid with letterboxing. |
| Every tile takes its clip's own aspect; no names on tiles. | A B-roll grid is a wall of pictures; the name is one hover away. | Uniform tiles with captions. |
| `Card` is memoised and subscribes to per-item booleans (`selectedId === item.id`). | One hover must not re-render the grid. | Subscribing every card to the whole store. |
| Type-anywhere search is a binding on the Library tab's key root, standing aside while a preview pane is open. | The canvas and Documents own their keys; the router gives the tab root's keys only to the Library tab; the pane keeps its own keys. | A global listener with a tab check. |
| The key tables are pure builders (`previewBindings`, `typeaheadBinding`, `armLibraryKeys`); `typeIntoSearch` is exported from `LibraryView`. | Testable in Node; `index.ts` stays wiring only. | The bindings inline in `index.ts`. |
| An embed opens with fresh filters (the picker: videos; the canvas panel: images) and the tab resets what an embed left behind. | The filters object is shared; an "images only" filter left by the panel showed "Nothing matches" over a directory of videos. | Separate filter objects per host. |
| The canvas panel draws its own head (title + search + three kind toggles) and the dock hides its generic head through `data-panel="library"`. | One panel needs it; the attribute hook already existed; a registry field can follow when a second panel asks. | A "custom head" contribution on the panel registry. |
| A pressed kind toggle clicked again means everything; there is no "all" button in the panel head. | Two or three icons in a narrow head; "all" needs no button. | A three-way switch. |
| The inner directory sidebar is not mounted in the canvas panel at all. | Roots are picked in the Library tab; a hidden panel would still subscribe and lay out. | Hiding it with CSS. |
| The Phosphor icons are imported per icon path, never the barrel. | The barrel re-exports every icon and costs seconds of transform per test file. | `import { X } from "@phosphor-icons/react"`. |
| Tiles carry no inline rename; double-click opens the pane. | Keyboard-first and minimal; the pane has the form. | Inline rename on tiles. |

### The bridges and the Inspector

| Decision | Why | What we rejected |
| --- | --- | --- |
| Both librarification doors (`sendToLibrary`, `librarifyNode`) fingerprint the STORED bytes and pass the card's own blob keys. | One clip is one `br_…` item whichever door opened it; nothing is copied for canvas-born or disk media. | An identity hash of the node id (two items per clip, no bytes read). |
| `sendToLibrary` decides blob-vs-path by the card's DATA, never its type. | A card that mirrors another card's media has the same fields; the data is the truth. | A list of type ids. |
| `library.sendNodeToLibrary` accepts any media card whose media is ready (`isMediaReady`); the kind comes from the manifest through `mediaTypeOf`; anything else is `NOT_READY`. | Readiness is a fact (a handle, metadata read, not broken), never a status word; new node types (a transcript card, a plugin's card) qualify without editing the command; a card still being read or unreadable cannot be filed. | A `status === "ready"` check; an `isReadyVideo` check that names two types. |
| The card remembers its twin (`data.libraryItemId`) with a write that takes no snapshot. | Filing is not an edit of the canvas. | A snapshot per Send. |
| The browser-demo session file is the one named copy. | Its bytes exist only as a session URL; capturing them is the only way the item outlives the tab. | Refusing to file session media. |
| `librarifyNode` refuses to mint an item whose bytes are missing. | An item that points at nothing can never play or export. | An offline item from birth. |
| Provenance (the prompt of the generator card, the project) rides into `origin`. | The Library is where a generated clip is described later; the prompt is part of its description. | Losing the prompt at filing. |
| A Library item lands on the canvas as an `asset` card built by `createNode("asset")`, with `libraryItemId`, its handle and its facts, one snapshot. | The canvas's own media card already plays a path or a blob key; a card with a handle and no `needsProbe` is ready by its facts from birth and skips the ingest queue. | A new "library card" node type; a constant "ready" word. |
| That card's box is the media card manifest's size rule, not a size of the Library's own. | One rule for one card type: a Library clip and a dropped file of the same shape get the same box. | The Library's own sizing (a 300-px-tall card at its aspect). |
| The three frame doors (start / end / ingredient) are one command with a `slot`, images only. | The generator's frame assignment is one function (`assignFrameFromSpec`); a video is not a frame. | Three commands. |
| The Inspector section shows for every media and audio card: the full form for a filed card, the SAME form on a draft otherwise; a card whose media is not ready (`isDisplayable` false) gets a note. | The user must never meet a "Send to Library" button before describing a clip; the first commit files it. | A "Send to Library" button, then the form. |
| `appliesTo` is decided from the manifest (`dataTypes`), never a type check in the panel. | Sections, not branches; a plugin's media card gets the section for free. | `node.type === …` in the panel. |
| The section reads the card through the graph index (`useNodeContent`). | A drag frame never re-renders the form. | A whole-graph selector. |
| `node.rename` and `node.setTags` mirror into the twin through the seam. | The card and its item must not disagree on a name or a tag; the mirror is a no-op when the plugin is off. | Editing only one side. |
| The metadata form dispatches `library.setItemMeta`; a strict partial patch of six fields. | Every control is a command (I18); an agent can name, tag and rate items. | Direct store writes from the form. |
| Text fields commit on blur or Enter, never per keystroke. | One command per decision, not per letter. | Live commands. |
| Screenshots wait for a PRESENTED frame (`requestVideoFrameCallback`) at the target time, and refuse to emit a stale grab. | `seeked` reports decoder position; drawing before presentation returned the previous frame (identical screenshots). | Drawing right after `seeked`. |
| A tainted source is re-fetched into one same-origin object URL held in a one-element cache with its own video slot. | File-served media taints the canvas; one offscreen element bounds the decoders and the URL is released with it. | An offscreen element per screenshot. |
| The exporter renders edited clips in real time with MediaRecorder and byte-copies the rest. | No ffmpeg, ever; an untouched clip must stay lossless and instant. | Re-encoding everything; shipping an encoder. |
| The export slot is released in a `finally`. | A failed export must not keep a decoder. | Releasing on success only. |
| A clip's fixed-field description (`desc`: shows, who, product, action, place, quality 1-5, goodFor, warnings, parts, describedBy) is a field of the ITEM, whose id derives from the file's fingerprint; it is also written into the sidecar manifest. | The description belongs to the FILE: moving it keeps it, another folder with the same bytes adopts it, and the same file is never described twice. | A separate descriptions table keyed by path; describing per location. |
| `library.describe` takes `describedBy` from the caller (a person at the app = person, an agent = agent, a plugin = plan); an agent or a plan never overwrites a person's description (`REJECTED` "A person described this clip."). | The person can always edit; their words outrank a guess. | Last write wins. |
| `library.describeQueue` is ONE tracked run per call ("Preparing N clips", lane `worker:python-worker`): a frame sheet per video through the `frameSheet` kind under `<appData>/library/sheets/`, the clip's words through `transcribeFile` ONLY when the clip has sound, and a long clip's `detectShots` windows as `suggestedParts` when that export exists. The call starts no new clip after `DESCRIBE_BUDGET_MS` (15 s), answers with the clips ready (`total` says what is left), and keeps each finished clip in a session cache keyed by the file's `hash` (cleared when the clip gets its `desc`; an existing sheet file is not remade); the default `limit` is 5 (at most 20). | The gateway cuts a tool at 25 s: a cut call would lose every transcription. One Processes row per call, and the agent looks at pictures, not at bytes; a silent clip is never sent to the transcriber. | A background run that answers at once (the agent then has nothing to describe in that answer); a run per clip; transcribing everything. |
| `library.search` scores in pure `search.ts`: every query word must be found; a word in the name counts 3, in a described field 2, in the free description / tags / categories 1; `kind`, `brand`, `product` and `minQuality` filter. | Search before generating a b-roll must be cheap and explainable. | A fuzzy or embedding search. |
| `library.countUse` records `{ planId, slotId, brand?, at }` on the item (the same plan + slot counts once); when `brand` is given and `knowledge.brand` answers `edit.noRepeat`, a second use of the same file for that brand answers `REJECTED`. An unknown command or brand means no rule. | The Library works with the knowledge plugin off, and a brand's rule is the brand's. | Importing the knowledge plugin; counting per use call. |

## Rules that must hold

- Nothing in `src/` outside `src/plugins/library/` imports the plugin (the registry excepted); core reaches it through `src/state/libraryAccess.ts` — `tests/library.plugin.test.ts`.
- The plugin's data model is protocol: `src/kernel/protocol/libraryTypes.ts` is the one shape core and the plugin share.
- The seam's default is a real, empty store; with the plugin off, every reader degrades to nothing and nothing throws.
- An item's id derives from its bytes; both librarification doors compute the same identity; one clip is one `br_…` item.
- `fingerprintPath` and the media-worker's `hash_file` stay byte-identical; the pinned two-language fixtures are the gate (`tests/libraryFsFallback.test.ts`, the crate's tests). Change one side alone and a test goes red.
- A scan is a cancellable `library.scan` run; hashing rides the worker behind `kernel.workerHash` with the in-page fallback (I1: browser mode keeps working); cancel discards partials; `unresponsive` is a stored FLAG, never a status.
- Stored bytes never change: trim and speed are `item.edit` metadata (I16); pictures and media copies are keys in the shared blob store, never bytes in an event, a command or the Library's database.
- Every Library picture is written through `storePicture` (`tests/pictureWriters.characterization.test.ts`); a tile draws its picture only through the card media layer, at its tier, never a 1280 per tile; only clip bytes (a session clip's `libmedia:` copy, a clip warmed back by `librarifyNode`) are primed directly.
- Every write to an item is a `library.*` command with a zod schema (I18); the metadata form and the preview pane dispatch, they do not write the store.
- One drag = one commit: the live trim / speed rides `useLiveEdit`; the command lands on commit (I19).
- The preview pane shows an item through MediaView only and yields to the fullscreen viewer (I17); `tests/mediaPlane.test.ts` checks that the pane renders `<MediaView`. A tile's hover clip is the card media layer's, counted in the `library.hover` slot; the screenshot and export lanes are counted offscreen creators.
- The pane's playhead is the Inspector clock; nothing in the pane re-renders React per frame.
- The plugin adds no key listener: its keys are the `library.preview` surface and the tab-root typeahead, registered through `ctx.surfaces` and gone with the plugin.
- Boot reads zero media: no URL warm-up, no probing until the tab mounts.
- The card's ids come from `newId` (C18) through `createNode`; `takeScreenshot`'s random fingerprint is the noted straggler.
- The kind of a card is decided from its manifest (`mediaTypeOf`), never a type literal; whether its media can be filed is `isMediaReady`, never a status word.
- `broll-library` stays on the factory-reset list; a plugin database opened through `ctx.databases.open` must be named `broll-<pluginId>` or `broll-<pluginId>-…`.
- The Library keeps no undo history; its data commands stay `undo: "none"`.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/plugins/library/manifest.ts](../../src/plugins/library/manifest.ts) | The contributions: tab, dock panel, Inspector section, settings card, six commands, docs. |
| [src/plugins/library/index.ts](../../src/plugins/library/index.ts) | `activate(ctx)`: registrations, the key tables, the seam, the store's init; the disposer. |
| [src/plugins/library/keys.ts](../../src/plugins/library/keys.ts) | `previewBindings` (the `library.preview` surface), `typeaheadBinding` (the tab root), `armLibraryKeys`, `PREVIEW_SURFACE`. |
| [src/plugins/library/previewHandle.ts](../../src/plugins/library/previewHandle.ts) | `setPreviewHandle`, `previewHandle` — the mounted pane the preview keys act on. |
| [src/plugins/library/libraryCore.ts](../../src/plugins/library/libraryCore.ts) | The pure brain: extensions, `mediaKindOf`, `buildId`, `mergeScan`, `dropRoot`, `toManifest`, `parseManifest`, `parseQuery`, `applyFilters`, `collectFacets`, `absolutePath`, `sanitizeFilename`, `upsertExternalItem`. |
| [src/plugins/library/libraryFs.ts](../../src/plugins/library/libraryFs.ts) | The IO: `fingerprintPath` / `fingerprintBlob`, `pickLibraryRoot`, `scanRoot` (with `ScanOptions`), the manifest read / write, `itemSrc`, `itemHandle`. |
| [src/plugins/library/libraryStorage.ts](../../src/plugins/library/libraryStorage.ts) | The `broll-library` database: `loadLibrary`, `saveItems`, `deleteItems`, `saveRoot`, `deleteRoot`. |
| [src/plugins/library/libraryStore.ts](../../src/plugins/library/libraryStore.ts) | The store: `init`, `runScan`, `queueProbes`, `reprobe` / `posterMissing` / `regenerateThumbnails`, `updateItem`, the canvas-root calls, `ingestExternal`, `exportBrolls`, `exportManifests`; `useFilteredItems`, `useFacets`. |
| [src/plugins/library/commands.ts](../../src/plugins/library/commands.ts) | The six `library.*` commands and `requireItem`. |
| [src/plugins/library/canvasBridge.ts](../../src/plugins/library/canvasBridge.ts) | `sendToLibrary(nodeId)`: canvas → Library for video cards. |
| [src/plugins/library/librarify.ts](../../src/plugins/library/librarify.ts) | `librarifyNode(node)`: canvas → Library for images and sound, with provenance. |
| [src/plugins/library/canvasIn.ts](../../src/plugins/library/canvasIn.ts) | `specOfItem`, `addItemToCanvas`, `placeScreenshotNode`. |
| [src/plugins/library/exporter.ts](../../src/plugins/library/exporter.ts) | Export B-Rolls: `pickExportFolder`, `exportItems`, the real-time render. |
| [src/plugins/library/LibraryView.tsx](../../src/plugins/library/LibraryView.tsx) | The screen: `Sidebar`, `EmbedHead`, `Toolbar`, `Grid`, `Card`, `ImageThumb`, `ChipEditor`, `copyItemImage`, `takeScreenshot`, `typeIntoSearch`, `LibraryView`. |
| [src/plugins/library/ItemPreview.tsx](../../src/plugins/library/ItemPreview.tsx) | The preview pane: `nodeLikeOf`, MediaView, the trim / speed rows, the clock-drawn readout, the handle the keys act on. |
| [src/plugins/library/ItemMetaForm.tsx](../../src/plugins/library/ItemMetaForm.tsx) | The metadata form of one item. |
| [src/plugins/library/InspectorLibraryMeta.tsx](../../src/plugins/library/InspectorLibraryMeta.tsx) | `LibraryMetaSection` and `DraftMetaForm`. |
| [src/plugins/library/LibraryPanel.tsx](../../src/plugins/library/LibraryPanel.tsx) | The left-dock panel (canvas embed with its menu extras). |
| [src/plugins/library/settingsSection.tsx](../../src/plugins/library/settingsSection.tsx) | Library hygiene: remove offline, regenerate thumbnails, reset, seed. |
| [src/plugins/library/useItemSrc.ts](../../src/plugins/library/useItemSrc.ts) | `useItemSrc` (an item's playable source, lazily through the SDK hook) and `useLibraryPoster` (the blob-key half). |
| [src/plugins/library/AutoInput.tsx](../../src/plugins/library/AutoInput.tsx), [StarRow.tsx](../../src/plugins/library/StarRow.tsx) | The autocomplete input (token mode for the search) and the star row. |
| [src/plugins/library/types.ts](../../src/plugins/library/types.ts) | Re-exports the protocol types. |
| [src/plugins/library/docs/index.md](../../src/plugins/library/docs/index.md) | The plugin's page in the Docs Hub (mirrored into `.claude/skills/` by the sync script). |
| [src/kernel/protocol/libraryTypes.ts](../../src/kernel/protocol/libraryTypes.ts) | `LibraryItem`, `LibraryRoot`, `LibraryLocation`, `ClipEdit`, `LibraryManifest`, `LibraryFilters`, `LibraryEmbed`, `LIBRARY_COLORS`, `MANIFEST_NAME`. |
| [src/state/libraryAccess.ts](../../src/state/libraryAccess.ts) | The seam: `LibraryAccess`, `libraryAccess()`, `setLibraryAccess`, `useLibraryAccess`. |
| [src/kernel/services/databases.ts](../../src/kernel/services/databases.ts), [pluginDb.ts](../../src/kernel/services/pluginDb.ts) | The reset list and closers; the plugin database door. |
| [src/kernel/plugins/host.ts](../../src/kernel/plugins/host.ts) | Enforces the `broll-<pluginId>` name on `ctx.databases.open`; registers the plugin's key surfaces. |
| [src/kernel/workers/client.ts](../../src/kernel/workers/client.ts), [src/worker/wiring.ts](../../src/worker/wiring.ts) | The worker client (`hashFile` guards a 64-hex answer) and `getWorkerClient`. |
| [src-tauri/workers/media-worker/src/main.rs](../../src-tauri/workers/media-worker/src/main.rs) | `hash_file` and the pinned fixtures. |
| [src/state/settingsWiring.ts](../../src/state/settingsWiring.ts) | The `kernel.workerHash` setting. |
| [src/inspector/nodeEdits.ts](../../src/inspector/nodeEdits.ts), [src/commands/defs/inspector.ts](../../src/commands/defs/inspector.ts) | `mirrorNameToLibrary`, `mirrorTagsToLibrary`; `node.rename`, `node.setTags`. |
| [src/kernel/registry/inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) | `mediaTypeOf`, `sectionApplies`. |
| [src/kernel/media/pool.ts](../../src/kernel/media/pool.ts), [src/preview/displayable.ts](../../src/preview/displayable.ts) | `isMediaReady` (what Send to Library checks); `isDisplayable` (what the Inspector section checks). |
| [src/media/pictures.ts](../../src/media/pictures.ts), [src/media/probe.ts](../../src/media/probe.ts), [src/media/ingestQueue.ts](../../src/media/ingestQueue.ts) | `storePicture`; `probeAndPoster`, `POSTER_MAX`; the bounded probe queue. |
| [src/media/card/](../../src/media/card/) | `CardMedia`, `CardPicture`, `cardMediaFrom`, `usePeaks` — the card media layer the grid, the pane's waveform and the Documents clip card draw through. |
| [src/media/MediaView.tsx](../../src/media/MediaView.tsx), [src/inspector/RangeDual.tsx](../../src/inspector/RangeDual.tsx), [src/inspector/SliderRow.tsx](../../src/inspector/SliderRow.tsx), [src/inspector/liveEdit.ts](../../src/inspector/liveEdit.ts), [src/media/useClock.ts](../../src/media/useClock.ts) | The preview box, the Inspector pieces the pane reuses, the clock readers. |
| [src/sidebar/LeftDock.tsx](../../src/sidebar/LeftDock.tsx), [src/styles.css](../../src/styles.css) | The dock stamps `data-panel`; the Library's generic head is hidden by CSS. |
| [tests/library.test.ts](../../tests/library.test.ts), [tests/library.characterization.test.ts](../../tests/library.characterization.test.ts) | The pure brain, the grammar, the manifest contract, the database name. |
| [tests/library.plugin.test.ts](../../tests/library.plugin.test.ts) | Activation through the real host, disable, the empty seam, the two data commands, NOT_READY by the facts, the grep gate. |
| [tests/libraryScanRun.test.ts](../../tests/libraryScanRun.test.ts), [tests/libraryFsFallback.test.ts](../../tests/libraryFsFallback.test.ts) | Scans as runs; the byte-identical fallback lane. |
| [tests/fp3.libraryPanel.test.ts](../../tests/fp3.libraryPanel.test.ts) | The dock panel's head and toggles. |
| [tests/mediaPlane.test.ts](../../tests/mediaPlane.test.ts) | The `<video>` sites, the foreign minters, one identity for both doors. |
| [tests/pictureWriters.characterization.test.ts](../../tests/pictureWriters.characterization.test.ts) | The Library's picture writes go through `storePicture`. |
| [tests/keyRouter.test.ts](../../tests/keyRouter.test.ts) | The router runs on the real Library key tables. |
| [docs/handbook/plugins.md](../../docs/handbook/plugins.md), [docs/handbook/command-catalog.md](../../docs/handbook/command-catalog.md) | The plugin's handbook row; the command rows. |

## Things that trip people up

- **"The Library is empty" from an agent or a bridge.** The store loads lazily. Every `library.*` handler and every seam reader awaits `init()` first; a new caller must too.
- **The plugin is off and a Library door does nothing.** That is the seam's empty default at work: `libraryAccess().present` is false, `EmbedView` is null, `updateItem` is a no-op. Check Settings → Plugins before hunting a bug.
- **Importing the plugin from core** trips `tests/library.plugin.test.ts`. Read through `libraryAccess()`; if the seam lacks what you need, add it to `LibraryStoreView` and fill it in `activate`.
- **A new metadata field** goes into `LibraryItem` and, if it should travel, into `LibraryManifest.items`, `toManifest` and `mergeScan`'s adoption block, plus the `library.setItemMeta` schema and `ItemMetaForm`. Forgetting the manifest means the field stays on one machine.
- **A new media extension** is one edit: `VIDEO_EXTS` / `IMAGE_EXTS` / `AUDIO_EXTS` in `libraryCore.ts`.
- **Changing the fingerprint** on one side only: the Rust worker and the page pin six digests each; `npm run check` and `cargo test` both go red until both sides move.
- **Writing a picture with `setPoster` yourself.** The tile would never get a thumbnail and a re-probe would leave a stale one. Write through `storePicture` (with `replace` for a re-probe).
- **Putting an `<img>` of the poster in a tile.** Draw through `CardMedia` with a `cardMediaFrom` source, a per-mount owner and a controlled hover; the tile then shows its thumbnail and never decodes the 1280.
- **A tile shows its colour and never a picture.** It has no `posterKey` and no probe queued: it shows the retry button. If a key exists but its bytes are gone, the tile calls `posterMissing` once and the probe runs again. Check the Terminal for `no preview for` / `no picture for`. The hygiene card's "Regenerate thumbnails" re-probes every video and image.
- **An image tile shows the full file.** The item has a size but no stored picture (its probe kept none); Regenerate thumbnails gives it one.
- **The store's own comment on `regenerateThumbnails` says "every video poster".** The code forgets and re-probes every video AND image item (not sound).
- **Hovering a tile in the Library tab also mounts a hover clip in the canvas dock's embed** when both show the same item: they share `hoveredId`. The owners are distinct, the hover state is not.
- **The panel's filters leak into the tab.** They must not: the tab resets the kind and the query when `embedOwnsFilters` is set. An embed that adds a new filter should clear it on mount too.
- **A preview key does nothing.** The pane takes the keys when a double-click opens it; a click on another panel moves the keys there. With no pane mounted, every `library.preview` binding answers null and the key goes to the next owner.
- **The pane's playhead stops moving while the canvas Inspector plays.** Both drive the Inspector clock and the newest driver wins; the older video goes quiet until it remounts.
- **`scanProgress` is read by the sidebar but nothing writes `found` / `done`** (only `resetLibrary` clears it); the live text comes from the `scanning` map. `probing` is counted but no screen reads it.
- **`purgeOffline` and `resetLibrary` change the in-memory map only**; `loadLibrary` brings the rows back at the next start. `removeRoot` deletes the root record but not the item rows `dropRoot` discarded. A hygiene action that must survive a restart has to call `deleteItems` / `deleteRoot`.
- **The card's star row writes `updateItem` directly**, unlike the form (which dispatches `library.setItemMeta`); a star click on a tile is not in the action log.
- **The activation's debug line says five commands**; the manifest, the bus and the test say six.
- **Pseudo-fingerprints exist.** Scans and both bridge doors use real content hashes. A screenshot gets a random `s…` (never dedupes), `librarifyNode` falls back to `c` + an identity hash only when no bytes are reachable, and the gallery migration mints `pub:<key>`. `buildId` prefixes them all with `br_`.
- **Windows paths.** `relPath` is always `/`-separated; `absolutePath` re-joins with `\` when the root path contains one. `sendToLibrary` stores `relKey` with forward slashes but `absPath` as given.
- **Browser mode is not the desktop.** Roots are session-only (`ephemeral`), manifests are read but never written, export means downloads, and the directory walk is Chromium-only.
- **The export is real time and `.webm` for edited or blob-backed items.** A sixty-second edit takes sixty seconds; an untouched disk clip keeps its bytes and extension. A blob-backed IMAGE with no edit is written under a `.webm` name by the same branch.
- **Screenshots of file-served media** fail the first `toBlob` (tainted canvas) and go through the refetch lane; clips over 150 MB or 240 s cannot be captured that way.
- **The pane's hints say Shift+S for the screenshot** and the keymap agrees (`editor.screenshot`); plain F is the canvas's "fit".
- **Only the dock panel hides the generic dock head.** A second panel that wants its own head needs the same `data-panel` CSS rule, or a registry field.

## Terms for the glossary

- **Library item** — one piece of media known by its content: a `br_…` id from its fingerprint, its locations, and its metadata.
- **Root** — a directory the Library scans, or a virtual canvas root (`canvas://<id>`) holding clips sent from one canvas.
- **Location** — one place an item's bytes live (`rootId` + a forward-slash `relPath`, or an `absPath`).
- **Fingerprint** — SHA-256 of a file's first 128 KB + last 128 KB + its size; identical on the page and in the media-worker.
- **Content-addressed id** — an id derived from the bytes, not the path; the same bytes anywhere give the same id.
- **Sidecar manifest** — `.broll-library.json`, the portable metadata written into each disk root.
- **Twin** — a canvas card's Library item, remembered as `data.libraryItemId`.
- **Clip edit** — an item's non-destructive `inSec` / `outSec` / `speed`; the bytes never change.
- **Media kind** — video, image or audio, decided from the file extension.
- **Facet** — a tag (`#word`) or a category (`@word`).
- **Search grammar** — plain words match text, `@word` filters a category, `#word` a tag.
- **Offline item** — an item whose every location vanished; its metadata is kept.
- **Probe** — a background job that opens a file once for its size, duration and picture.
- **Library picture** — `libposter:<id>`: an item's stored 1280 picture (a video's poster, an image's copy) with its 480 px thumbnail.
- **Library seam** — `src/state/libraryAccess.ts`, the interface core reads the Library through; empty by default, filled by the plugin.
- **Embed** — the Library screen inside another host: the Documents picker or the left-dock panel.
- **Library preview surface** — `library.preview`, the key table of the preview pane, acting on its preview handle.
- **Export bucket** — the set of items "Export B-Rolls" renders or copies.
- **Library scan** — a cancellable kernel run (`library.scan`) that walks and fingerprints one root.
- **Worker hash** — the `kernel.workerHash` setting: fingerprint files in the media-worker process, with the in-page fallback.
