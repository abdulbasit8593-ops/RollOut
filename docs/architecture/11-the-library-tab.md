# Chapter 11 — The Library tab: content-addressed catalog, scanning, sidecar manifests, filters, the clip editor, export, and the canvas bridge

> **FP1-6 note (2026-09-05):** the Library is a PLUGIN now — every file this chapter names under `src/library/` lives in `src/plugins/library/` (moved as-is; its data model is protocol: `src/kernel/protocol/libraryTypes.ts`). Its tab, left-dock panel, Inspector section, settings card and five commands are registered from `activate(ctx)`; core reaches it only through the seam `src/state/libraryAccess.ts` (Documents, the rename mirror, the legacy fullscreen viewer, the controller). The **clip editor** (§4.4, §4.5, §5.6 Editor, §5.7 Timeline) is deleted: the preview pane is `ItemPreview.tsx` — MediaView + the Inspector's trim range and speed slider, committing through `library.setItemEdit`. The plugin's own docs (`src/plugins/library/docs/index.md`, in the Docs Hub) are the current reference; the walkthroughs below are as-built history.

> **FP1-2 note (2026-09-05):** the canvas no longer mounts the Library clip editor and node double-click no longer opens it — the **Inspector** panel (`src/inspector/`, `docs/handbook/inspector.md`) follows the selection with `MediaView` as the one preview box, and double-click goes fullscreen (`media.fullscreen`). The editor described here still exists for the Library tab and the Documents embed until FP1-6 replaces it. Paths and line anchors below are as-built history.


> **Files covered:** [src/library/types.ts](../../src/library/types.ts) · [src/library/libraryCore.ts](../../src/library/libraryCore.ts) · [src/library/libraryFs.ts](../../src/library/libraryFs.ts) · [src/library/libraryStorage.ts](../../src/library/libraryStorage.ts) · [src/library/libraryStore.ts](../../src/library/libraryStore.ts) · [src/library/LibraryView.tsx](../../src/library/LibraryView.tsx) · [src/library/Timeline.tsx](../../src/library/Timeline.tsx) · [src/library/waveform.ts](../../src/library/waveform.ts) · [src/library/AutoInput.tsx](../../src/library/AutoInput.tsx) · [src/library/StarRow.tsx](../../src/library/StarRow.tsx) · [src/library/exporter.ts](../../src/library/exporter.ts) · [src/library/canvasBridge.ts](../../src/library/canvasBridge.ts) · [src/canvas/ToolsRail.tsx](../../src/canvas/ToolsRail.tsx) (the `CanvasLibPanel` embed) · [src/canvas/frameAssign.ts](../../src/canvas/frameAssign.ts) (`assignFrameFromSpec`, used by the embed's right-click items) · [tests/library.test.ts](../../tests/library.test.ts)
> **Read this after:** chapters 01, 03, 04, 08   **Time to read:** ~70 min

---

## 1. What this part is for (plain words)

You have b-roll clips (short video files) scattered across many folders on your disk. You want ONE place that lists all of them, lets you tag, star and describe them, lets you trim them, and lets you export the ones you picked — **without ever moving, renaming or copying the original files**. The Library tab is that place.

Three promises shape everything in this chapter:

1. **Catalog, don't move.** The Library only *remembers where* a file is. It never relocates it. (This is Adobe Lightroom's idea, and the code says so in [types.ts:9](../../src/library/types.ts#L9).)
2. **Identical files are one item.** If the same video sits in three folders, the Library shows it once, with three "locations". It can do this because an item's id is computed from the file's *bytes*, not its name or path (called **content addressing**, like git; [types.ts:5](../../src/library/types.ts#L5)).
3. **Metadata is portable.** Next to the videos, in every folder you added, the Library writes a small JSON file called `.broll-library.json` (a **sidecar manifest**). Copy the folder to another machine, point that machine's Library at it, and all your names, tags, stars and trims come back ([types.ts:11](../../src/library/types.ts#L11)).

On top of that the Library is also the app's **one media editor**: double-clicking a ready media node on the canvas, a tile in the Documents tab's *embedded library panel*, or a card in the Library itself opens the same editor panel (player + waveform timeline + metadata fields). (Double-clicking an *assigned* clip card inside a document is a different path — it sets a `docsStore.libPlayer` flag that, as far as I can find, nothing renders; see §8.) Finally, a **bridge** lets a canvas send its clips to the Library and lets the Library drop items onto the canvas.

---

## 2. Words you need to know first

- **store** — one JavaScript object that holds a group of related data plus the functions that change it. This app uses the library **zustand** for stores (zustand: a tiny library that keeps the app's data in one object and lets React components subscribe to just the piece they need). The Library's store is `useLibrary` in [libraryStore.ts](../../src/library/libraryStore.ts).
- **subscribe / selector** — a component "subscribes" to a store by calling `useLibrary((s) => s.items)`; the small function `(s) => s.items` is the **selector** (it picks the one field you care about). The component re-renders only when that field changes.
- **action** — a function inside a store that changes the store's data (e.g. `updateItem`).
- **component / hook / prop / state** — see chapter 01. Short version: a component is a function that returns screen; a hook is a `use…` function a component calls to remember things or run code at the right moment; a prop is an argument passed into a component; state is data that changes while the program runs.
- **React context** — a way to hand a value to every component nested inside a provider without passing props down by hand. The Library uses one (`LibraryEmbedCtx`) to tell every card "you are inside the canvas panel, so double-click means *add to canvas*".
- **Tauri / webview / IPC** — Tauri wraps the web page in a native window; the **webview** is the embedded browser (WebView2 on Windows); **IPC** (inter-process communication) is how the web page asks the Rust side to do things like read a file. Chapter 03.
- **`@tauri-apps/plugin-fs`** — the Tauri plugin that gives the web page file-system functions (`readDir`, `stat`, `open`, `readTextFile`, `writeTextFile`, `copyFile`, `writeFile`). Each one is an IPC call.
- **`@tauri-apps/plugin-dialog`** — the plugin that opens native "choose a folder" dialogs.
- **asset protocol / `convertFileSrc`** — Tauri cannot let a `<video>` tag load `C:\clips\a.mp4` directly. `convertFileSrc(path)` turns the path into a special URL (`http://asset.localhost/...`) that the webview is allowed to stream. The app wraps it as `toMediaSrc` ([platform.ts:22](../../src/platform/platform.ts#L22)).
- **IndexedDB** — the browser's built-in database. It lives inside the webview's profile folder on disk and survives restarts. The Library has its own IndexedDB database named `broll-library`.
- **`idb`** — a small library that makes IndexedDB's awkward callback API into promises (`openDB`, `getAll`, `put`, `delete`).
- **object store** — a "table" inside an IndexedDB database. The Library has two: `items` and `roots`.
- **blob** — a bag of raw bytes with a MIME type (e.g. a JPEG poster, or a whole `.webm` video) held in memory or in IndexedDB.
- **object URL** — a temporary `blob:…` URL that lets an `<img>` or `<video>` display a blob. Made with `URL.createObjectURL(blob)`.
- **poster** — a small JPEG thumbnail grabbed from near the start of a video (the probe seeks to 1 s in, or 10 % of the length for very short clips — [probe.ts:80-81](../../src/media/probe.ts#L80)), shown on cards. Made by the probe (chapter 08).
- **probe** — loading a media file once, off-screen, to learn its duration, width, height and to grab a poster. `probeAndPoster` in [probe.ts:113](../../src/media/probe.ts#L113).
- **hash / SHA-256** — a hash function turns any amount of bytes into a fixed-size "fingerprint" (SHA-256 gives 32 bytes = 64 hex characters). Change one byte of the input and the fingerprint changes completely; the same input always gives the same fingerprint. `crypto.subtle.digest("SHA-256", …)` is the browser's built-in implementation.
- **content-addressed id** — an id derived from the bytes of the thing (here `br_` + the first 16 hex characters of the hash). Same bytes anywhere ⇒ same id.
- **root** — a folder the user pointed the Library at (called a "directory" in the UI). Also used for a *virtual* folder that holds clips sent from a canvas (a **canvas root**). Type `LibraryRoot`.
- **location** — one place an item's bytes live: `{ rootId, relPath }`. An item can have many locations.
- **relPath** — a path relative to the root, always with forward slashes (`hooks/ocean.mp4`), so the manifest reads the same on Windows and Mac.
- **manifest / sidecar** — the `.broll-library.json` file written into each root. "Sidecar" = a metadata file that rides beside the media.
- **schema** — the fixed shape of a JSON document (which fields, which types). The manifest has `schema: "broll-library"`, `version: 1`.
- **scan** — walk a root folder recursively, list every media file, fingerprint each one, and merge the result into the items map.
- **merge** — combine a fresh scan with the items the Library already knows, without losing metadata.
- **missing / offline** — an item whose file is gone from every known location. Its metadata is kept; it is hidden unless "Show offline" is on.
- **debounce** — wait a short time after the *last* change before doing work, so ten quick edits cause one write. The manifest write is debounced 1.5 s.
- **queue / worker pool** — a line of jobs where only N run at once. The Library's poster probes run through an `IngestQueue` with concurrency 2.
- **facet** — a filter dimension (tags, categories). `collectFacets` lists every tag/category in use.
- **search grammar** — the small language of the search box: plain words = text, `@word` = category, `#word` = tag.
- **non-destructive edit** — trim (In/Out) and speed saved as *numbers* (`ClipEdit`) next to the item; the video file is never changed.
- **Web Audio / `OfflineAudioContext` / `decodeAudioData`** — the browser's audio engine. `decodeAudioData` turns a file's bytes into raw sample numbers (one float per sample, −1..1). An `OfflineAudioContext` is an audio engine that does not play to the speakers; here it is used only for decoding.
- **`AudioContext` + `createMediaElementSource` + `createMediaStreamDestination`** — a way to take the sound coming out of a `<video>` element and route it into a stream instead of the speakers (used by the exporter).
- **`MediaRecorder`** — a browser API that records a media stream (video frames + audio) into a `.webm` blob in real time.
- **`canvas.captureStream(30)`** — turns an HTML `<canvas>` (the 2-D drawing surface, *not* the app's infinite canvas) into a 30-fps video stream.
- **tainted canvas** — when you draw a cross-origin image/video onto a `<canvas>`, the browser marks it "tainted" and refuses `toBlob()` (security). File-served media (`asset.localhost`) counts as cross-origin, which is why the editor re-fetches bytes into a same-origin `blob:` URL.
- **`requestVideoFrameCallback`** — a browser callback that fires when a video frame has actually been *presented* on screen, with the frame's `mediaTime`.
- **File System Access API** — the browser API (`window.showDirectoryPicker`) that lets a plain web page read a folder the user picks. Only Chromium browsers; handles live only for the session.
- **virtualized grid / masonry** — render only the cards that are on screen (plus a margin), and place them column by column at their own aspect ratios so there are no gaps.
- **embed / host** — the Library rendered *inside* another tab (the canvas panel or the docs panel). `LibraryEmbed.mode` is `"canvas"` or `"docs"`; `ToolsRail`'s `host` prop says which tab the rail sits in.
- **`libraryItemId`** — a field stamped onto a canvas node's `data` that says "this node is a twin of library item X".
- **gsap** — a JavaScript animation library ("GreenSock"). The editor calls `gsap.fromTo(...)` once, to slide the panel in from the right.
- **`React.memo`** — wraps a component so React skips re-rendering it when its props did not change. `Card` is wrapped this way, so hovering one card does not redraw the others.
- **`requestAnimationFrame` (rAF)** — asks the browser to call your function right before the next screen repaint (about 60 times a second). Used for the editor's playhead loop and the exporter's paint loop.
- **`ResizeObserver`** — a browser API that calls you back whenever an element's size changes. The grid uses it to re-measure its width.
- **pointer capture** (`setPointerCapture`) — tells the browser "send every following pointer-move/pointer-up to this element even if the pointer leaves it". This is how the timeline handles and the panel resize grips keep dragging.
- **idempotent** — safe to call more than once; the second call changes nothing (`init` checks `ready` and returns early).
- **fire-and-forget** — starting an async job without waiting for its result, written `void saveItems(...)` in this code.
- **djb-style hash** — a tiny, fast string-hash formula (multiply by 33, add the character code). Not cryptographic; `openMediaEditor` uses it only to hash an *identity string*, never file bytes.

---

## 3. The big picture

```text
                         ┌──────────────────────────── UI (React) ───────────────────────────┐
                         │  LibraryView.tsx                                                  │
                         │  ┌──────────┐ ┌──────────────────────────┐ ┌────────────────────┐ │
                         │  │ Sidebar  │ │ Toolbar (AutoInput,      │ │ Editor (player,    │ │
                         │  │ roots,   │ │ sort, StarRow, colors,   │ │ Timeline+waveform, │ │
                         │  │ kind,    │ │ export bucket, chips)    │ │ ChipEditor, facts) │ │
                         │  │ offline  │ ├──────────────────────────┤ │                    │ │
                         │  │          │ │ Grid (virtualized        │ │ also mounted alone │ │
                         │  │          │ │ masonry of Card tiles)   │ │ as <LibraryEditor> │ │
                         │  └──────────┘ └──────────────────────────┘ └────────────────────┘ │
                         └───────────────▲───────────────────────────────────▲────────────────┘
      reads via selectors / calls actions│                                   │
                         ┌───────────────┴───────────────────────────────────┴────────────────┐
                         │  libraryStore.ts  (zustand `useLibrary`)                           │
                         │  roots · items · filters · selectedId · editingId · hoveredId      │
                         │  bucketIds · exporting · scanning · probing                        │
                         │  actions: init addDirectory rescanRoot removeRoot updateItem       │
                         │  setFilters openEditor ingestExternal exportBrolls exportManifests │
                         │  purge/retarget/pruneCanvasRoot …                                  │
                         └──┬────────────────┬─────────────────┬───────────────┬─────────────┘
                            │                │                 │               │
               pure logic   │     disk I/O   │      persist    │     export    │
                            ▼                ▼                 ▼               ▼
                   ┌──────────────┐  ┌──────────────┐  ┌────────────────┐ ┌──────────────┐
                   │libraryCore.ts│  │ libraryFs.ts │  │libraryStorage  │ │ exporter.ts  │
                   │ buildId      │  │ pickLibrary  │  │ IndexedDB      │ │ copyFile /   │
                   │ mergeScan    │  │ Root         │  │ "broll-library"│ │ MediaRecorder│
                   │ toManifest   │  │ scanRoot     │  │ items · roots  │ │ render       │
                   │ parseManifest│  │ fingerprint* │  └────────────────┘ └──────────────┘
                   │ applyFilters │  │ read/write   │
                   │ parseQuery   │  │ RootManifest │        shared with the canvas side:
                   │ dropRoot     │  │ itemSrc      │        getStorage().get/setPoster (blob store)
                   │ upsertExt…   │  └──────┬───────┘        posterUrls cache · IngestQueue · probe
                   └──────────────┘         │
                                            ▼
                              @tauri-apps/plugin-fs  (desktop)        OR   File System Access API (browser)
                              readDir · stat · open/seek/read ·            showDirectoryPicker · File handles
                              readTextFile · writeTextFile

      Canvas side ──► canvasBridge.ts  sendToLibrary(nodeId)  ──► useLibrary.ingestExternal(...)
      Canvas side ◄── ToolsRail.tsx   CanvasLibPanel (embedded LibraryView, mode "canvas") ──► addItemToCanvas
```

**Walk-through.** The picture has three layers. At the top, `LibraryView.tsx` draws the screen; it never touches the disk. In the middle, `libraryStore.ts` holds the data and runs the "stories" (scan, probe, export). At the bottom, three helper modules do one kind of work each: `libraryCore.ts` is pure math on plain objects (no I/O at all, fully unit-tested), `libraryFs.ts` does every disk operation, `libraryStorage.ts` does every IndexedDB operation, and `exporter.ts` writes files out. To the right of the picture live the canvas connections: `canvasBridge.ts` pushes clips *into* the Library, `ToolsRail.tsx` shows the Library *inside* the canvas and pulls items out.

**Analogy.** Think of a museum's catalog office. The exhibits (video files) stay in their rooms (folders) — the office never carries them around. Each exhibit gets a catalog number stamped from its *material* (the content hash), so two identical casts get the same number even if one is in the east wing and one in storage. The office keeps a card file (IndexedDB) for fast lookups, and it also pins a printed inventory sheet (the sidecar manifest) on the door of every room, so if the card file burns down, someone can rebuild it room by room. Visitors (the UI) ask the front desk (the store); the front desk sends runners (libraryFs) to the rooms. The "pure brain" (libraryCore) is the rule book the front desk follows — what to do when an exhibit vanishes, how to merge two inventories — and it is the part you can test on paper without a building.

---

## 4. Step by step: what happens when…

### 4.1 Life of "Add directory" (a scan)

1. User clicks **Add directory** in the sidebar → `s().addDirectory()` at [LibraryView.tsx:175](../../src/library/LibraryView.tsx#L175).
2. `addDirectory` ([libraryStore.ts:312](../../src/library/libraryStore.ts#L312)) calls `pickLibraryRoot()` ([libraryFs.ts:86](../../src/library/libraryFs.ts#L86)). On desktop this opens Tauri's native folder dialog (`openDialog({ directory: true })`, line 88) and returns a `LibraryRoot` `{ id: newId("root"), path, name, addedAt }` (line 91). In the browser it calls `window.showDirectoryPicker()` (line 96), keeps the directory handle in the module-level `browserRoots` map (line 104) and marks the root `ephemeral: true` (line 102). `null` means the user cancelled (or, in the browser, that `showDirectoryPicker` does not exist at all — non-Chromium browsers, line 94).
3. If a desktop root with the same `path` already exists, nothing happens (line 315; the check is written `r.path === root.path && !root.ephemeral`, so browser roots — always `ephemeral` — skip it). Otherwise the root is added to the store (`set roots`, line 316) and saved to IndexedDB (`saveRoot`, line 317). The sidebar re-renders and shows the new directory row immediately.
4. `runScan(root)` ([libraryStore.ts:174](../../src/library/libraryStore.ts#L174)) starts. First it writes `scanning[root.id] = "scanning…"` (line 175) so the sidebar row shows a spinner.
5. `scanRoot(root, onProgress)` ([libraryFs.ts:155](../../src/library/libraryFs.ts#L155)) walks the folder. Desktop: `walkDesktop` (line 118) calls `readDir(dir)` (an IPC call to Rust), skips names starting with `.` (line 121), recurses into sub-folders (line 126), and for every file whose extension is in `VIDEO_EXTS`/`IMAGE_EXTS` (`isMediaFile`, [libraryCore.ts:27](../../src/library/libraryCore.ts#L27)) calls `stat` to get the byte size (line 128). It builds `relPath` with forward slashes (line 124). Browser: `walkBrowser` (line 134) iterates the directory handle's entries, asks each file handle for its `File`, and caches it in `browserFiles` (line 148).
6. `onProgress({ found, hashed: 0 })` fires; the store turns it into the text `"0/37 fingerprinted"` in `scanning`. Then each file is fingerprinted one at a time: since Phase 11 the desktop path hashes in the **media-worker process** when `kernel.workerHash` is on (byte-identical digests — pinned parity fixtures; a per-file failure falls back to `fingerprintPath` in the page), `fingerprintPath(absPath, size)` otherwise, or `fingerprintBlob(file)` in the browser; progress ticks after each. The scan is also a visible, cancellable kernel run now (`library.scan` in Processes). The webview path stays the slow part (every `open`/`seek`/`read` is an IPC round-trip).
7. Back in `runScan`: `readRootManifest(root)` ([libraryFs.ts:181](../../src/library/libraryFs.ts#L181)) looks for `.broll-library.json` in the root (`exists` then `readTextFile`), parses it with `parseManifest` ([libraryCore.ts:178](../../src/library/libraryCore.ts#L178)), or returns `null`.
8. `mergeScan(items, root.id, entries, manifest, now)` ([libraryCore.ts:64](../../src/library/libraryCore.ts#L64)) produces the new items map (details in §5.2). This is pure, synchronous, and tested.
9. The store commits: `items = merged`, the root gets `lastScanAt` (lines 184-188). **The grid re-renders with the new cards now** — before posters exist, so tiles show a spinner placeholder.
10. Persistence: `persistItems()` (line 189) writes every item to IndexedDB; `saveRoot` (line 190) writes the root; on desktop `writeRootManifest` (line 191) writes `.broll-library.json` into the folder right away (not debounced here).
11. `queueProbes()` (line 192) enqueues one probe job per item that has no poster yet into the `probeQueue` (an `IngestQueue(2)`, line 93 — two decoders at a time). As each job finishes it stores the poster under `libposter:<id>` in the blob store, primes the object-URL cache, and calls `updateItem` with `posterKey`, `durationSec`, `width`, `height` (lines 155-163). Each `updateItem` re-renders just that card (the card subscribes via `usePosterUrl`).
12. `finally`, the `scanning[root.id]` entry is deleted (lines 194-198) and the row shows the item count again.

Nothing here is undoable (the Library has no undo history; the canvas's undo stack is a different system — chapter 04).

```text
 click Add directory
        │
        ▼
 pickLibraryRoot ──► LibraryRoot ──► set roots + saveRoot
        │
        ▼
 runScan: scanning["root"]="scanning…"
        │
        ▼
 scanRoot ── walk (readDir/stat) ──► [{relPath,size}] ── fingerprint each ──► [{relPath,size,hash}]
        │                                                     ▲ progress "3/37 fingerprinted"
        ▼
 readRootManifest ──► LibraryManifest | null
        │
        ▼
 mergeScan(items, rootId, entries, manifest, now) ──► new items map  (pure)
        │
        ├─► set items/roots            (grid shows tiles, no posters yet)
        ├─► saveItems / saveRoot       (IndexedDB)
        ├─► writeRootManifest          (.broll-library.json, desktop only)
        └─► queueProbes ──► IngestQueue(2) ──► probeAndPoster ──► setPoster libposter:<id> ──► updateItem
```

### 4.2 Life of "edit a tag / name / stars"

1. In the editor, `ChipEditor` ([LibraryView.tsx:758](../../src/library/LibraryView.tsx#L758)) calls `onChange(next)` → `update({ tags: next })` → `useLibrary.getState().updateItem(item.id, patch)` ([LibraryView.tsx:990](../../src/library/LibraryView.tsx#L990)). Stars on a card call `updateItem(item.id, { stars })` directly ([LibraryView.tsx:404](../../src/library/LibraryView.tsx#L404)).
2. `updateItem` ([libraryStore.ts:336](../../src/library/libraryStore.ts#L336)) merges the patch, stamps `updatedAt`, sets the store (line 340) — the card/editor re-render — then `saveItems([next])` (one IndexedDB put, line 341) and `scheduleManifest(rootIds)` (line 342).
3. `scheduleManifest` ([libraryStore.ts:105](../../src/library/libraryStore.ts#L105)) is the **debounce**: for each root the item lives in, it clears the old timer and starts a new 1.5 s one (line 115). When the timer fires it writes `toManifest(items, rootId)` to that root's `.broll-library.json`. Canvas roots and browser mode are skipped (lines 106, 113).

### 4.3 Life of "hover a card" (hover-play)

1. Mouse enters a tile → `setHovered(item.id)` ([LibraryView.tsx:363](../../src/library/LibraryView.tsx#L363)); only non-missing items.
2. `hoveredId` is one global field, so only one card plays at a time. Each `Card` subscribes with `useLibrary((s) => s.hoveredId === item.id)` (line 321).
3. The hovered card computes `src = itemSrc(item, roots)` only if hovered, not missing, and a video (line 325). It renders `<video className="hoverv" src muted autoPlay loop playsInline onPlaying=…>` (lines 377-387) on top of the poster `<img>`.
4. When the browser fires `playing`, `videoOn` becomes true, class `hoverv on` is applied, and CSS fades its opacity from 0 to 1 over 0.18 s ([styles.css:782-788](../../src/styles.css#L782)) — poster cross-fades to video, no blink.
5. Mouse leaves → `setHovered(null)` (lines 363-365) → `src` becomes null → the `<video>` unmounts.

### 4.4 Life of "double-click a card" (open the editor)

1. `onDoubleClick` ([LibraryView.tsx:357](../../src/library/LibraryView.tsx#L357)): missing items are ignored; if an embed provides `onDouble` that runs instead (canvas embed = add to canvas); otherwise `openEditor(item.id)`.
2. `openEditor` ([libraryStore.ts:348](../../src/library/libraryStore.ts#L348)) sets `editingId`, `selectedId`, and clears `hoveredId`.
3. `Editor` ([LibraryView.tsx:827](../../src/library/LibraryView.tsx#L827)) subscribes to `editingId`; its reset effect (lines 898-910) copies the item's name/description/edit into local React state and animates the panel in with gsap.
4. `rawSrc = itemSrc(item, roots)` (line 1018); `useSameOriginSrc` (line 463) starts playing it immediately and, for files under 80 MB, fetches the bytes once and swaps in a `blob:` URL (needed later for screenshots — see "tainted canvas").
5. The `<video>` (line 1152) loads; `onLoadedMetadata` (line 1042) sets duration, seeks to `edit.inSec`, applies `playbackRate`, and starts playing. A `requestAnimationFrame` loop (lines 913-926) keeps the playhead state `t` fresh and **loops playback inside [in, out]** (line 918).
6. `Timeline` (line 1207) asks `getPeaks` for the waveform (async; see §5.8) and draws.

### 4.5 Life of "drag the In handle"

1. Pointer down on the `<canvas className="edit-timeline">` → `onPointerDown` ([Timeline.tsx:117](../../src/library/Timeline.tsx#L117)) decides the mode by distance: within 8 px of the In edge → `"in"`, of the Out edge → `"out"`, else `"seek"` (line 124-125).
2. Each move calls `onEditLive(newIn, outSec)` ([Timeline.tsx:134](../../src/library/Timeline.tsx#L134)) with a minimum gap of 0.05 s.
3. In the editor, `liveEdit` ([LibraryView.tsx:891](../../src/library/LibraryView.tsx#L891)) updates local `edit` state (panel re-renders), sets `playbackRate`, and arms a 350 ms timer that will call `commitEdit`.
4. Pointer up → `onEditCommit()` ([Timeline.tsx:139](../../src/library/Timeline.tsx#L139)) → `commitEdit()` ([LibraryView.tsx:885](../../src/library/LibraryView.tsx#L885)): if the edit covers the whole clip at speed 1 it stores `edit: undefined` (no edit), else `updateItem(id, { edit })` → IndexedDB + debounced manifest. The video file is untouched: **non-destructive**.

### 4.6 Life of "Export bucket"

1. Right-click a card → **Add to export bucket** → `toggleBucket(id)` ([LibraryView.tsx:339](../../src/library/LibraryView.tsx#L339), [libraryStore.ts:461](../../src/library/libraryStore.ts#L461)). The card shows a download badge.
2. Click **Export bucket (N)** in the toolbar ([LibraryView.tsx:277](../../src/library/LibraryView.tsx#L277)) → `exportBrolls()` ([libraryStore.ts:446](../../src/library/libraryStore.ts#L446)): guards against a running export, collects the bucket items, asks `pickExportFolder()` (native dialog; browser returns the string `"downloads"`), sets `exporting = { total, done: 0 }` (the button turns into a progress readout), then awaits `exportItems(...)`.
3. `exportItems` ([exporter.ts:126](../../src/library/exporter.ts#L126)) loops **sequentially** over items. For each: `hasRealEdit` (line 119) decides between (a) `renderEdited` — a real-time offscreen playback recorded by `MediaRecorder` to a `.webm` ([exporter.ts:51](../../src/library/exporter.ts#L51)) — and (b) a lossless byte copy: canvas-generated items come out of the blob store (line 156-162), disk items are `copyFile`d (line 166). Filenames are the library name sanitized and de-duplicated (`uniqueName`, line 135).
4. Progress callbacks `set({ exporting: p })`; `finally` clears `exporting` (line 457). In the browser every output becomes a download (`downloadBlob`, line 41).

### 4.7 Life of "Send to Library" from the canvas

1. Right-click a ready video node on the canvas → "Send to Library" ([FlowCanvas.tsx:329](../../src/canvas/FlowCanvas.tsx#L329)) → `sendToLibrary(node.id)` ([canvasBridge.ts:17](../../src/library/canvasBridge.ts#L17)).
2. Generated video (`genVideo`, line 25): bytes come from the blob store (`getPoster(d.blobKey)`), get fingerprinted with `fingerprintBlob` (line 31), and `ingestExternal` is called with `mediaBlob`, `posterBlob` and `relKey: gen/<hash16>.webm` (line 37).
3. Uploaded disk file (`asset`, desktop, not ephemeral, line 50): `stat(d.path)` gives the size (line 51) — and throws if the file is gone, which the outer `catch` turns into a toast; `fingerprintPath` (line 53) hashes the real file; `ingestExternal` receives `relKey = path with forward slashes` and `absPath = d.path` (lines 59-60) — **no bytes are copied**, the item points at the original file.
4. Browser/ephemeral file (line 68): the bytes are fetched from the blob URL, fingerprinted, and stored (`relKey: sent/<hash16>`).
5. `ingestExternal` ([libraryStore.ts:466](../../src/library/libraryStore.ts#L466)) finds or creates the **canvas root** `canvas://<canvasId>` named `Canvas · <name>` stamped with the active `projectId` (lines 468-481), runs the pure `upsertExternalItem` — identical bytes dedupe into an existing item — and (Phase 5) points the item at the keys it was handed (`mediaBlobKey`/`posterKey` — the canvas node's own `genvid:`/`poster:genvid:`/`poster:h:` keys, no copy); only a browser-demo session file, whose bytes exist nowhere else, is still copied under `libmedia:<id>`/`libposter:<id>`. Then it sets the store and saves the item.
6. A toast "Sent to Library · <canvas name>" appears (line 90).

### 4.8 Life of "double-click a library tile inside the canvas panel"

1. `CanvasLibPanel` ([ToolsRail.tsx:46](../../src/canvas/ToolsRail.tsx#L46)) renders `<LibraryView embed={{ mode: "canvas", onDouble: addItemToCanvas, menuExtras }}>`.
2. Double-click → `embed.onDouble(item)` → `addItemToCanvas(item)` ([canvasIn.ts:36](../../src/library/canvasIn.ts#L36)): builds a `FrameSpec` with the absolute path (`specOf`, line 22), computes a 300 px-tall size at the item's aspect, finds the screen centre in flow coordinates via `getRf().screenToFlowPosition`, nudges with `cascadeFrom`, then `store.snapshot()` + `store.mutate(...)` adds an `asset` node with `data.libraryItemId = item.id`, `path`, `blobKey`, `posterKey`, `width`, `height`, `durationSec` (lines 50-79). **This one IS undoable** because it goes through the canvas store's snapshot (chapter 04).

---

## 5. File by file

### 5.1 [types.ts](../../src/library/types.ts) — the data model

**Purpose:** every shape the Library uses, plus the design notes that justify them (lines 1-14).

| Export | What it is | Who uses it |
| --- | --- | --- |
| `LibraryColor`, `LIBRARY_COLORS` ([16-35](../../src/library/types.ts#L16)) | the 8 color labels | Toolbar/Editor color dots, `applyFilters` |
| `LibraryRoot` ([38-52](../../src/library/types.ts#L38)) | a folder (or virtual canvas source): `id`, `kind?: "fs" \| "canvas"`, `projectId?`, `path`, `name`, `addedAt`, `lastScanAt?`, `ephemeral?` | store, sidebar, fs, exporter |
| `LibraryLocation` ([55-61](../../src/library/types.ts#L55)) | `{ rootId, relPath, absPath? }` — one place the bytes live | everywhere |
| `Stars` ([63](../../src/library/types.ts#L63)) | `0..5` | StarRow, filters |
| `ClipEdit` ([66-70](../../src/library/types.ts#L66)) | `{ inSec, outSec, speed }` | editor, exporter, manifest |
| `LibraryItem` ([73-103](../../src/library/types.ts#L73)) | one clip (see field table below) | everywhere |
| `LibraryManifest` ([106-131](../../src/library/types.ts#L106)) | the sidecar JSON shape | `toManifest`, `parseManifest` |
| `MANIFEST_NAME` ([133](../../src/library/types.ts#L133)) | `".broll-library.json"` | fs |
| `LibrarySort` ([135](../../src/library/types.ts#L135)) | `"added" \| "name" \| "stars" \| "duration"` | toolbar select |
| `LibraryFilters`, `EMPTY_FILTERS` ([137-161](../../src/library/types.ts#L137)) | the filter bar's state | store, `applyFilters` |

**`LibraryItem` fields, one by one:**

- `id` — `br_` + 16 hex of the hash ([75](../../src/library/types.ts#L75)). For clips that did not come from a scan the "hash" is a pseudo-hash (`c…`, `s…`, `pub:…`) — see §8.
- `hash`, `size` — the full SHA-256 hex and the byte size; both re-stamped on every scan.
- `locations` — array of `LibraryLocation`. Empty ⇒ the item is offline.
- `name`, `description`, `categories[]`, `tags[]`, `stars`, `color` — user metadata. `name` defaults to the file name without extension.
- `durationSec?`, `width?`, `height?` — filled by the probe (or adopted from the manifest).
- `mediaKind?` — `"video"` (default when absent) or `"image"` ([87](../../src/library/types.ts#L87)). Decided by file extension in `mediaKindOf`.
- `origin?` — provenance for generated media: `prompt`, `projectId`, `projectName`, `model`, `createdAt` ([89](../../src/library/types.ts#L89)). Set by `openMediaEditor`, `takeScreenshot`, and the gallery migration. **Not** written to the manifest.
- `posterKey?` — blob-store key of the thumbnail (`libposter:<id>`).
- `mediaBlobKey?` — blob-store key of the *whole media* for app-owned clips (`libmedia:<id>`, or a canvas take's own `blobKey`) ([94](../../src/library/types.ts#L94)). When set, `itemSrc` plays from the blob store.
- `edit?` — the non-destructive trim/speed ([96](../../src/library/types.ts#L96)); `undefined` = use the whole clip.
- `addedAt`, `updatedAt` — timestamps.
- `missing?` — true when no location has the file ([100](../../src/library/types.ts#L100)).
- `probeQueued?` — transient "a probe is queued or done this session" ([102](../../src/library/types.ts#L102)); reset to false on `init`.

**Gotchas.** `LibraryRoot.kind` is optional and `undefined` means `"fs"` — the code always checks `r.kind === "canvas"` / `!== "canvas"`, never `=== "fs"`. `LibraryManifest.items[*]` has `relPaths: string[]` (plural, per root) while `LibraryItem` has `locations` — `toManifest` converts one into the other.

### 5.2 [libraryCore.ts](../../src/library/libraryCore.ts) — the pure brain

**Purpose:** all the rules, no I/O, no store ([1-8](../../src/library/libraryCore.ts#L1)). Everything in here is synchronous and unit-tested.

| Export | What it does | Callers |
| --- | --- | --- |
| `VIDEO_EXTS`, `IMAGE_EXTS` ([17-19](../../src/library/libraryCore.ts#L17)) | `mp4 mov webm mkv m4v avi` / `png jpg jpeg webp gif bmp avif` | `isVideoFile`, `isMediaFile`, `mediaKindOf` |
| `isVideoFile(name)` ([21](../../src/library/libraryCore.ts#L21)) | extension test | tests only (I found no caller in `src/` — looks unused by the app) |
| `isMediaFile(name)` ([27](../../src/library/libraryCore.ts#L27)) | video **or** image | `walkDesktop`, `walkBrowser` |
| `mediaKindOf(name)` ([32](../../src/library/libraryCore.ts#L32)) | `"image"` if the extension is an image ext, else `"video"` | `mergeScan` |
| `buildId(hashHex)` ([38](../../src/library/libraryCore.ts#L38)) | `` `br_${hashHex.slice(0, 16)}` `` | `mergeScan`, `upsertExternalItem`, tests |
| `filenameStem(relPath)` ([42](../../src/library/libraryCore.ts#L42)) | `"clips/ocean waves.mp4"` → `"ocean waves"` | `mergeScan` |
| `ScanEntry` ([49-53](../../src/library/libraryCore.ts#L49)) | `{ relPath, size, hash }` — what a scan hands to the merge | `scanRoot` → `mergeScan` |
| `mergeScan(items, rootId, entries, manifest, now)` ([64](../../src/library/libraryCore.ts#L64)) | the merge rules (below) | `runScan` |
| `dropRoot(items, rootId)` ([126](../../src/library/libraryCore.ts#L126)) | remove a root's locations; items left with none are deleted unless app-owned | `removeRoot`, `init` (ephemeral roots) |
| `toManifest(items, rootId, now)` ([147](../../src/library/libraryCore.ts#L147)) | build the sidecar for one root | `scheduleManifest`, `runScan`, `exportManifests` |
| `parseManifest(text)` ([178](../../src/library/libraryCore.ts#L178)) | JSON parse + `schema === "broll-library"` gate | `readRootManifest` |
| `parseQuery(query)` ([195](../../src/library/libraryCore.ts#L195)) | the search grammar | `applyFilters` |
| `applyFilters(items, f)` ([208](../../src/library/libraryCore.ts#L208)) | filter + sort | `useFilteredItems` |
| `collectFacets(items)` ([241](../../src/library/libraryCore.ts#L241)) | sorted unique tags / categories | `useFacets` |
| `absolutePath(root, relPath)` ([252](../../src/library/libraryCore.ts#L252)) | join with the root's own separator | fs, exporter, ToolsRail, Editor facts |
| `manifestPathFor(root)` ([259](../../src/library/libraryCore.ts#L259)) | `absolutePath(root, ".broll-library.json")` | fs |
| `sanitizeFilename(name)` ([264](../../src/library/libraryCore.ts#L264)) | strip `<>:"/\|?*` and control chars, collapse spaces, max 120, fallback `"clip"` | exporter |
| `ExternalEntry` ([274-283](../../src/library/libraryCore.ts#L274)) | what "Send to Library" hands the merge | `ingestExternal` |
| `upsertExternalItem(items, rootId, entry, now)` ([286](../../src/library/libraryCore.ts#L286)) | insert-or-merge one canvas-sent clip | `ingestExternal` |

**The id derivation (how it works and why it is safe enough):**

```text
   file on disk (say 2.3 GB)
   ┌──────────────────────────────────────────────────────────────────────┐
   │ first 128 KB │ ........... (never read) ........... │ last 128 KB    │
   └──────┬───────────────────────────────────────────────────────┬───────┘
          │                                                       │
          ▼                                                       ▼
      head bytes  ++  tail bytes  ++  size as 8-byte big-endian integer
                          │
                          ▼   crypto.subtle.digest("SHA-256")
              64 hex chars, e.g. a1b2c3d4e5f60718 9f…
                          │
                          ▼   buildId  (libraryCore.ts:38)
                    "br_a1b2c3d4e5f60718"
```

The hash happens in `libraryFs.ts` (§5.3); `buildId` just keeps the first 16 hex characters (64 bits). Why only the ends of the file? The header comment ([libraryCore.ts:2-7](../../src/library/libraryCore.ts#L2)) gives the reason: it is the **size → partial-hash cascade** that duplicate finders like fclones and rmlint use. Reading 256 KB per file instead of gigabytes keeps a scan of a huge folder fast, and encoded video bytes differ within the first kilobytes unless the files really are identical, so collisions are not a practical worry. Including the *size* in the hash is the cheap extra guard: two different files would need the same head, same tail AND same length. My reading: the trade-off accepted here is that two files that differ *only* in the middle bytes (say, a re-encode that kept the container header and trailer byte-identical and the same length) would wrongly merge — vanishingly rare for real media, and the header comment explicitly accepts it.

**`mergeScan` rules (lines 64-123), in order:**

1. Copy every existing item but **strip this root's locations** (lines 72-75). Files that still exist will re-add themselves; files that vanished will not.
2. For each scan entry compute `id = buildId(hash)`. If an item with that id already exists (from this root, another root, or a canvas), just append the location if it is new, refresh `size`/`hash`, and set `missing: false` (lines 79-93). **Metadata is untouched** — so a renamed file, or a second copy in another folder, keeps its name/tags/stars. The test at [library.test.ts:36-45](../../tests/library.test.ts#L36) proves "two directories → one item, two locations".
3. Brand-new id: build a fresh item. If this root's **manifest** knows the id, adopt `name`, `description`, `categories`, `tags`, `stars`, `color`, `durationSec`, `width`, `height`, `edit`, `addedAt`, `updatedAt` from it (lines 95-115); otherwise `name = filenameStem(relPath)`, everything else empty. This adoption is what makes a folder portable ([library.test.ts:76-91](../../tests/library.test.ts#L76)).
4. Finally, any item left with zero locations gets `missing: true` (lines 118-121) — metadata preserved ([library.test.ts:47-60](../../tests/library.test.ts#L47)).

Note a subtle consequence of step 2+3: manifest metadata is adopted **only for ids the library has never seen**. If you already have the item from folder A and then add folder B whose manifest has a different name for the same bytes, B's manifest is ignored for it. The test comment says it: "first sighting names it" ([library.test.ts:44](../../tests/library.test.ts#L44)).

**`dropRoot` (lines 126-144)** has a newer policy than its docstring suggests: the comment at lines 130-132 explains that removing a directory now **deletes** its items outright ("no more armies of 'file offline' ghosts"), except items whose bytes live in the app (`mediaBlobKey`) which survive with the location removed. Items that also live in another root keep their other locations ([library.test.ts:62-72](../../tests/library.test.ts#L62)).

**`toManifest` (lines 147-176)** includes only items that have at least one location in that root (line 155), and writes `relPaths` (all of this root's paths for the item). It does **not** write `mediaKind`, `origin`, `posterKey`, `mediaBlobKey`, or `missing` — those are app-local.

**`parseQuery` (lines 195-206):** split on whitespace; `#x` → tags, `@x` → categories (lower-cased); a lone `#` or `@` is ignored; the rest joins into one lower-cased text string. `"@product #pour golden hour"` → `{ categories: ["product"], tags: ["pour"], text: "golden hour" }` ([library.test.ts:134-139](../../tests/library.test.ts#L134)).

**`applyFilters` (lines 208-238)**, in order: hide `missing` unless `showOffline` (209); `mediaKind` (210); root (215); `minStars` (216); colors — item must have one of the selected colors (217); tags — item must have **every** wanted tag, case-insensitive, combining chip filters and `#` tokens (220); categories likewise (221); free text — substring of `name + description + tags + categories` (222-227). Then sort: `added` newest first, `name` alphabetical, `stars` descending then newest, `duration` longest first (231-237).

**`absolutePath` (lines 252-257)**: picks `\` if the root path contains a backslash, otherwise `/`, converts the forward-slash `relPath` accordingly, and joins. This is why `relPath` can stay portable in the manifest while Windows paths still work.

**`upsertExternalItem` (lines 286-329)**: same content-addressing as `mergeScan` — if `buildId(hash)` exists, append the `{ rootId, relPath: relKey, absPath }` location (if new), fill in missing `durationSec/width/height`, set `missing: false`; else create a fresh item with the given name. Test: "a canvas clip matching a scanned file merges into the SAME item" ([library.test.ts:181-186](../../tests/library.test.ts#L181)).

### 5.3 [libraryFs.ts](../../src/library/libraryFs.ts) — all the I/O, both platforms

**Purpose:** the only library file that reads the disk. Desktop uses `@tauri-apps/plugin-fs` + `plugin-dialog` ([12-13](../../src/library/libraryFs.ts#L12)); browser uses the File System Access API (session-only). Header [1-11](../../src/library/libraryFs.ts#L1).

| Export | What it does | Callers |
| --- | --- | --- |
| `fingerprintPath(absPath, size)` ([55](../../src/library/libraryFs.ts#L55)) | open file, read head (≤128 KB) and tail, SHA-256 with size | `scanRoot`, `canvasBridge` |
| `fingerprintBlob(file)` ([66](../../src/library/libraryFs.ts#L66)) | same using `Blob.slice` | `scanRoot` (browser), `canvasBridge` |
| `pickLibraryRoot()` ([86](../../src/library/libraryFs.ts#L86)) | native folder dialog / `showDirectoryPicker` → `LibraryRoot \| null` | `addDirectory` |
| `ScanProgress` ([113](../../src/library/libraryFs.ts#L113)) | `{ found, hashed }` | `runScan` |
| `scanRoot(root, onProgress)` ([155](../../src/library/libraryFs.ts#L155)) | walk + fingerprint → `ScanEntry[]` | `runScan` |
| `readRootManifest(root)` ([181](../../src/library/libraryFs.ts#L181)) | read + parse `.broll-library.json`, `null` on any failure | `runScan` |
| `writeRootManifest(root, manifest)` ([199](../../src/library/libraryFs.ts#L199)) | `writeTextFile(JSON, 2-space)`; returns false in browser or on error | store |
| `downloadJson(filename, data)` ([211](../../src/library/libraryFs.ts#L211)) | browser fallback: make a blob, click an `<a download>` | `exportManifests`, DocsView |
| `itemSrc(item, roots)` ([224](../../src/library/libraryFs.ts#L224)) | a URL a `<video>`/`<img>` can load, or `null` | Card, Editor, probes, exporter, DocsView |

**The fingerprint, line by line.** `CHUNK = 128 * 1024` (line 21). `sha256Hex(parts)` (25-35) concatenates the byte arrays and calls `crypto.subtle.digest("SHA-256", …)`, then turns the 32-byte digest into 64 hex chars. `sizeBytes(size)` (37-41) encodes the size as an 8-byte big-endian unsigned integer (`DataView.setBigUint64`) so the same size always adds the same 8 bytes. `readAt(file, offset, len)` (43-53) does `file.seek(offset, SeekMode.Start)` then loops `file.read(...)` until it has `len` bytes (the plugin may return fewer bytes per call). `fingerprintPath` (55-64) opens with `{ read: true }`, reads the head (`min(CHUNK, size)`), reads the tail only if the file is bigger than one chunk (otherwise an empty array, so small files are hashed once, not twice), and always `close()`s in `finally`. `fingerprintBlob` (66-73) is the same using `Blob.slice(...).arrayBuffer()`.

Both produce identical hashes for identical bytes — that is why a canvas clip fingerprinted from a blob and the same file fingerprinted from disk land on the same id.

**Browser mode, precisely.** Three module-level maps (lines 78-80): `browserRoots` (rootId → `FileSystemDirectoryHandle`), `browserFiles` (`rootId::relPath` → `File`), `browserUrls` (same key → object URL). These live only in memory, so the roots are stamped `ephemeral: true` and `init` drops them on the next start ([libraryStore.ts:224-230](../../src/library/libraryStore.ts#L224)). `walkBrowser` (134-152) uses `for await (const [name, child] of handle.entries())` (Chromium-only, note the `@ts-expect-error` at line 140). Manifests can be *read* from a browser root (`getFileHandle(MANIFEST_NAME)`, line 190) but never written (`writeRootManifest` returns false, line 200). The sidebar shows "Browser demo: folders last for this session only." ([LibraryView.tsx:192](../../src/library/LibraryView.tsx#L192)).

**`walkDesktop` (118-132)** skips dot-files/dirs (so `.broll-library.json` itself is never treated as media), builds the absolute child path using whatever separator the parent path uses (line 122-123), recurses, and `stat`s only media files. Each `readDir`/`stat` is one IPC round-trip, so a folder with thousands of files takes a while; there is no parallelism here.

**`itemSrc` (224-246)**, in priority order: (1) if `mediaBlobKey` is set and its object URL is already cached (`peekPosterUrl`), return that; (2) for each location: skip unknown roots; a location with `absPath` on desktop → `toMediaSrc(absPath)`; skip canvas roots (their locations without `absPath` are not files); desktop fs root → `toMediaSrc(absolutePath(root, relPath))`; browser → cached object URL or create one from the `File`. Returns `null` if nothing is playable. **Gotcha:** `peekPosterUrl` is synchronous — if the object URL for a `mediaBlobKey` has not been warmed yet, `itemSrc` falls through to locations; `init` warms them all with `getPosterUrl` ([libraryStore.ts:233-235](../../src/library/libraryStore.ts#L233)).

**Permissions.** None of this works unless the Tauri capability file allows it: [src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json) grants `fs:allow-read-dir`, `fs:allow-stat`, `fs:allow-exists`, `fs:allow-open`, `fs:allow-read-text-file`, `fs:allow-write-text-file`, `fs:allow-write-file`, `fs:allow-copy-file`, `fs:allow-mkdir` and `fs:allow-read-file`, each with path scope `**` (any path), plus the plain, unscoped `fs:allow-read` and `fs:allow-seek` (what `readAt`'s `file.read`/`file.seek` need), `fs:default`, `core:default`, and `dialog:default`. Note: `fs:allow-mkdir` and `fs:allow-read-file` are granted, but no file in `src/library/` calls `mkdir` or `readFile` (the library's plugin-fs imports are `open, readDir, readTextFile, stat, writeTextFile, exists` in `libraryFs.ts`, `copyFile, writeFile` in `exporter.ts`, `stat` in `canvasBridge.ts`). Media playback needs the asset protocol scope `["**"]` in [tauri.conf.json:23-25](../../src-tauri/tauri.conf.json#L23). Chapter 03 explains capabilities.

### 5.4 [libraryStorage.ts](../../src/library/libraryStorage.ts) — the Library's own IndexedDB

**Purpose:** persist `items` and `roots` locally for instant startup ([1-6](../../src/library/libraryStorage.ts#L1)). It is a *separate* database (`broll-library`) from the canvas's `broll-canvas` so either can evolve alone.

| Export | What it does | Callers |
| --- | --- | --- |
| `loadLibrary()` ([24](../../src/library/libraryStorage.ts#L24)) | `getAll("items")` + `getAll("roots")` | `init` |
| `saveItems(items)` ([30](../../src/library/libraryStorage.ts#L30)) | one readwrite transaction, `put` each | `persistItems`, `updateItem`, `ingestExternal` |
| `deleteItems(ids)` ([37](../../src/library/libraryStorage.ts#L37)) | `delete` each | `purgeCanvasRoot` |
| `saveRoot(root)` ([44](../../src/library/libraryStorage.ts#L44)) | `put("roots")` | `addDirectory`, `runScan`, `ingestExternal`, `retargetCanvasRoot`, migration |
| `deleteRoot(id)` ([49](../../src/library/libraryStorage.ts#L49)) | `delete("roots")` | `removeRoot`, `init`, `purgeCanvasRoot`, `retargetCanvasRoot` |

`getDb()` (12-22) opens `broll-library` version 1 once and caches the promise; on first creation the `upgrade` callback makes two object stores, both keyed by `id` (`keyPath: "id"`). **Roots** are the `LibraryRoot` records — the folders (and virtual canvas sources) the user added. **Items** are the `LibraryItem` records, including transient fields like `probeQueued` (which `init` resets).

Poster and media *blobs* are **not** here: they go into the canvas database's generic `posters` object store via `getStorage().setPoster(key, blob)` ([storage.ts:85](../../src/storage/storage.ts#L85)) under keys `libposter:<id>` and `libmedia:<id>` — the comment at [libraryStorage.ts:3-5](../../src/library/libraryStorage.ts#L3) explains the store is "a generic blob store". Chapter 04 owns that store.

**Gotcha:** there is no "delete all" here, and `saveItems` only `put`s. Actions that only shrink the in-memory map without calling `deleteItems` leave stale rows in the DB (see §8).

### 5.5 [libraryStore.ts](../../src/library/libraryStore.ts) — state + orchestration

**Purpose:** the zustand store `useLibrary` — the front desk. Header [1-9](../../src/library/libraryStore.ts#L1) states the scan flow. Module-level singletons: `probeQueue = new IngestQueue(2)` ([93](../../src/library/libraryStore.ts#L93)) and `manifestTimers` ([94](../../src/library/libraryStore.ts#L94)).

**Every field** (interface [45-91](../../src/library/libraryStore.ts#L45), defaults [205-216](../../src/library/libraryStore.ts#L205)):

| Field | Meaning | Written by | Read by |
| --- | --- | --- | --- |
| `ready` | `init` has run | `init` | `init` guard only |
| `roots: LibraryRoot[]` | all directories + canvas roots | add/remove/scan/ingest/canvas-root actions | Sidebar, Card (`itemSrc`), Editor, exporter, ToolsRail, DocsView, canvasBuilder |
| `items: Record<id, LibraryItem>` | the catalog, keyed by id | scan, updateItem, ingest, purge… | everything |
| `filters: LibraryFilters` | the filter bar | `setFilters`, `clearFilters`, `removeRoot`, `LibraryView` embed effect | Sidebar, Toolbar, `useFilteredItems` |
| `selectedId` | the card with the ring | `select`, `openEditor` | Card |
| `editingId` | item open in the editor | `openEditor` | Editor, LibraryView (keyboard), useShortcuts (Esc) |
| `hoveredId` | the one hover-playing card | `setHovered`, `openEditor` (clears) | Card |
| `exporting: ExportProgress \| null` | export in progress | `exportBrolls` | Toolbar button |
| `scanning: Record<rootId, string>` | progress text per scanning root | `runScan` | Sidebar |
| `probing: number` | probes in flight | `queueProbes` | **nobody** — I found no reader in `src/` |
| `scanProgress: Record<rootId,{found,done}>` | per-root progress | **only reset** in `resetLibrary` — no action ever fills it | Sidebar (line 167, always empty) |
| `bucketIds: string[]` | the export bucket | `toggleBucket` | Toolbar, Card, `exportBrolls` |

**Internal helpers (closed over `set`/`get`):**

- `persistItems(ids?)` ([99-102](../../src/library/libraryStore.ts#L99)) — `saveItems` for all or a subset. Fire-and-forget (`void`).
- `scheduleManifest(rootIds)` ([105-118](../../src/library/libraryStore.ts#L105)) — the 1.5 s debounced sidecar write per root; skips browser and canvas roots.
- `queueProbes()` ([121-172](../../src/library/libraryStore.ts#L121)) — for each item without `posterKey`, not missing, not already queued: images (only those still lacking `width`, line 126) get an `Image()` load to learn `naturalWidth/Height` (125-144) — no poster is stored for images, the card shows the file itself via `ImageThumb`; videos get `probeAndPoster(src, "video")` through the queue, storing the poster as `libposter:<id>` (145-170). `probing` counts video jobs only.
- `runScan(root)` ([174-200](../../src/library/libraryStore.ts#L174)) — the scan story (§4.1).

**Every action:**

- `init` ([218-239](../../src/library/libraryStore.ts#L218)) — idempotent (`if (get().ready) return`). Loads from IndexedDB, resets `probeQueued`, drops ephemeral roots with `dropRoot` and deletes them from the DB, sets `ready`, warms object URLs for `mediaBlobKey` items, queues probes, then kicks off `migrateGalleryData`. Called by `LibraryView`'s mount effect ([LibraryView.tsx:1306](../../src/library/LibraryView.tsx#L1306)) — which means **the library is loaded lazily**, the first time any LibraryView (tab or embed) mounts. Note: the canvas-embedded `LibraryEditor` does not call `init`; `openMediaEditor` relies on `useLibrary.getState()` which may still have empty `items` if no LibraryView has ever mounted — in practice `CanvasLibPanel`'s effect or the docs panel (`libOpen.docs` defaults to `true`, [appStore.ts:117](../../src/state/appStore.ts#L117)) usually ran first. I could not confirm from the code alone that every path guarantees `init` before `openMediaEditor`.
- `migrateGalleryData` ([241-310](../../src/library/libraryStore.ts#L241)) — one-time (guarded by `localStorage bcv:galleryMigrated`): if an old `broll-gallery` IndexedDB exists, its folders become fs roots (rescanned) and its "published" images become app-owned image items with `mediaBlobKey`, `origin`, `stars: liked ? 3 : 0`; then the old DB is deleted. Chapter 13 covers the legacy Gallery.
- `addDirectory` ([312](../../src/library/libraryStore.ts#L312)), `rescanRoot` ([321](../../src/library/libraryStore.ts#L321); refuses canvas roots), `removeRoot` ([326](../../src/library/libraryStore.ts#L326); `dropRoot`, clears the root filter, `dbDeleteRoot`, `persistItems`).
- `updateItem(id, patch)` ([336](../../src/library/libraryStore.ts#L336)) — §4.2.
- `setFilters(patch)` ([345](../../src/library/libraryStore.ts#L345)), `clearFilters` ([346](../../src/library/libraryStore.ts#L346); keeps `rootId` and `sort`), `select` ([347](../../src/library/libraryStore.ts#L347)), `openEditor` ([348](../../src/library/libraryStore.ts#L348)), `setHovered` ([444](../../src/library/libraryStore.ts#L444)).
- **Canvas-root lifecycle** — `purgeCanvasRoot(canvasId)` ([351](../../src/library/libraryStore.ts#L351)), `retargetCanvasRoot(old, new, name)` ([370](../../src/library/libraryStore.ts#L370)), `pruneCanvasRoots(liveIds, projectId)` ([393](../../src/library/libraryStore.ts#L393)) — explained right below.
- `purgeOffline` ([403](../../src/library/libraryStore.ts#L403)) — drops `missing` items from the in-memory map (Settings → "Remove offline items", [SettingsView.tsx:98](../../src/docs/SettingsView.tsx#L98)).
- `resetLibrary` ([411](../../src/library/libraryStore.ts#L411)) — empties items/roots in memory (Settings → "Reset library", [SettingsView.tsx:101](../../src/docs/SettingsView.tsx#L101)).
- `seedFake(n)` ([417](../../src/library/libraryStore.ts#L417)) — dev helper: n fake items with mixed aspects to test the grid ([SettingsView.tsx:104](../../src/docs/SettingsView.tsx#L104)). Not persisted.
- `exportBrolls` ([446](../../src/library/libraryStore.ts#L446)), `toggleBucket` ([461](../../src/library/libraryStore.ts#L461)) — §4.6.
- `ingestExternal(entry, ctx)` ([466](../../src/library/libraryStore.ts#L466)) — §4.7. Returns the item id. Note the `projectId` stamp is fetched with a dynamic `import("../projects/projectsStore")` (line 477) to avoid an import cycle.
- `exportManifests` ([503](../../src/library/libraryStore.ts#L503)) — desktop: write every fs root's sidecar now; browser: download one combined JSON (`roots` + `items`).

**Selector helpers (exported hooks):** `useFilteredItems()` ([524](../../src/library/libraryStore.ts#L524)) = `applyFilters(Object.values(items), filters)` — recomputed on every render of the caller (no memo); `useFacets()` ([530](../../src/library/libraryStore.ts#L530)) = `collectFacets(...)`.

**What exactly is a "canvas root"?** A `LibraryRoot` with `kind: "canvas"`, `path: "canvas://<canvasId>"`, `name: "Canvas · <canvas name>"`, and `projectId` = the active project when it was created ([libraryStore.ts:471-478](../../src/library/libraryStore.ts#L471)). It is *virtual*: nothing is scanned, no manifest is written, and the sidebar hides its Rescan button ([LibraryView.tsx:154](../../src/library/LibraryView.tsx#L154)). Items that were sent from that canvas (or opened in the editor from it, or screenshotted from it) get a **location** whose `rootId` is the canvas root's id and whose `relPath` is the `relKey` (`gen/<hash>.webm`, a forward-slash disk path, `sent/<hash>`, `shot:<…>`, or a blob key), optionally with `absPath` for real disk files. The sidebar lists only canvas roots whose `projectId` matches the active project (or that have none) ([LibraryView.tsx:141](../../src/library/LibraryView.tsx#L141)). Their lifecycle is driven by the controller (chapter 04):

| Controller event | Library action | What it does |
| --- | --- | --- |
| `enterProject(projectId)` → after `openCanvas` ([controller.ts:130](../../src/state/controller.ts#L130)) | `pruneCanvasRoots(index.order, projectId)` | for every canvas root of **this project** (or with no `projectId`) whose canvas id is not in the workspace index any more, call `purgeCanvasRoot` ([393-401](../../src/library/libraryStore.ts#L393)) |
| `deleteActiveCanvas("purge")` ([controller.ts:224](../../src/state/controller.ts#L224)) | `purgeCanvasRoot(canvasId)` | remove that root; items whose **only** location was that root are deleted (from memory and IndexedDB via `deleteItems`); items with other locations just lose that location ([351-369](../../src/library/libraryStore.ts#L351)). Note: unlike `dropRoot`, this deletes even items with `mediaBlobKey` — the only escape is an untyped `global` flag (line 359) that **no code in `src/` sets** (I grepped). |
| `deleteActiveCanvas("safe")` with nodes moved to a surviving canvas ([controller.ts:221](../../src/state/controller.ts#L221)) | `retargetCanvasRoot(oldId, newId, newName)` | if the target canvas has no root yet, the old root is re-pathed/renamed in place (370-380); otherwise every location pointing at the old root is re-pointed at the target root and the old root is deleted (381-391) |

### 5.6 [LibraryView.tsx](../../src/library/LibraryView.tsx) — the screen

**Purpose:** every visual piece of the Library tab, and the two exports other tabs mount. Header comment [1-17](../../src/library/LibraryView.tsx#L1) (partly stale — see §8).

| Export | What | Who mounts it |
| --- | --- | --- |
| `LibraryEmbed` + `LibraryEmbedCtx` ([84-90](../../src/library/LibraryView.tsx#L85)) | `{ mode: "docs" \| "canvas", onPick?, onDouble?, menuExtras? }` and the React context carrying it | `CanvasLibPanel`, `DocsView` |
| `takeScreenshot(item, video)` ([505](../../src/library/LibraryView.tsx#L505)) | grab the current frame as PNG into the library (+ canvas node) | Editor button/F key, `Fullscreen.tsx` |
| `LibraryEditor` ([823](../../src/library/LibraryView.tsx#L823)) | just `<Editor />` — the editor panel on its own | `BrollCanvasApp` inside `.canvas-stage` ([BrollCanvasApp.tsx:76](../../src/BrollCanvasApp.tsx#L76)) |
| `LibraryView({ embed? })` ([1289](../../src/library/LibraryView.tsx#L1289)) | the whole tab (or an embed) | `BrollCanvasApp` when `view === "library"` ([85](../../src/BrollCanvasApp.tsx#L85)); `CanvasLibPanel`; `DocsView` ([904](../../src/docs/DocsView.tsx#L904)) |

**Layout** (from `LibraryView`, lines 1371-1393): `.library-view` → `[Sidebar?] [.lib-main: .lib-topline(side-toggle?, Toolbar) + Grid] [Editor?]`. The sidebar is open by default for the full tab and closed for embeds (`sideOpen`, line 1336; a `PanelLeft` toggle appears only in embeds, 1377-1385). The Editor is rendered inside the view for the full tab and the docs embed, but **not** for the canvas embed (line 1390) — the canvas uses the separately mounted `LibraryEditor` that floats over the canvas stage (CSS `.canvas-stage > .lib-details`, [styles.css:1914](../../src/styles.css#L1914)). That is what "LibraryEditor mounted in canvas-stage" means: the same `Editor` component, placed as an absolutely-positioned right-side panel on top of the flow canvas, so double-clicking a node opens the library editor without leaving the canvas.

Two mount effects: the embed effect (1337-1346) resets `mediaKind` to `"video"` for docs and `"image"` for canvas and clears `query`/`rootId`/`showOffline` — **on the shared global `filters`**, so opening an embed changes what the main tab shows next time; and `init()` (1349-1351). A **type-anywhere** listener (1354-1369) appends printable keys to the search box when the Library *tab* is active (`useApp.getState().view === "library"`) and no input is focused and no editor is open.

**`Sidebar` (97-194):** the All/Videos/Images switch (`setFilters({ mediaKind })`), the "Show offline" chip (full tab only), "All directories" with a count of non-missing items, one row per root (filtered by project for canvas roots) showing the scanning text or the item count, Rescan (fs roots, full tab) and Remove buttons, "Add directory", and "Export JSON" (`exportManifests`). It reads `scanProgress` at line 167, which is always empty (see store table).

**`Toolbar` (198-313):** the search `AutoInput` in `tokenMode` whose suggestion pool follows the token being typed (`@` → categories, `#` → tags, else item names; 208-213) and whose `inputRef` is wired to the module variable `searchEl` (230-237) so the type-anywhere listener can focus it; the sort `<select>`; `StarRow` for `minStars`; the 8 color dots; a Clear button when anything is active; the **Export bucket (N)** button with inline progress; and a second row of `@category` / `#tag` facet chips from `useFacets()`.

**`Card` (317-408, `React.memo`):** subscribes to `roots`, its own `selected`/`hovered`/`inBucket` booleans, and `usePosterUrl(item.posterKey)`. Context menu (330-344) = bucket toggle, "Open in editor", plus `embed.menuExtras`. The tile's `aspectRatio` is the item's own (`width / height`, default 9:16; line 347). Thumb = `ImageThumb` for images, poster `<img>` for videos, or a spinner/"missing" placeholder; hover video; badges for color, duration, `✂` edit, `×N` locations, bucket, "file offline"; a `StarRow` that appears on hover (`.card-stars`).

**`Grid` (711-797):** a **virtualized justified masonry**. `useTileSize("library", 150)` gives the density slider value (persisted in `localStorage bcv:tiles:library`, [SizeCtl.tsx:5-12](../../src/media/SizeCtl.tsx#L5)). A measuring effect (723-746) tracks the container width/height/scroll (`ResizeObserver`, `resize`, `scroll`). Column count = how many `tileW` columns fit; real column width = container width shared exactly (752-755) — the comment at 748-751 explains "edge to edge, no leftover strip". `layout` (756-767) places each item into the currently shortest column at `h = colW / aspect`. Only cells within the scroll window ± 900 px (`OVERSCAN`, 769-770) are rendered, absolutely positioned with `transform: translate(x, y)` inside a `.lib-abs` box whose height is the tallest column (787-792). This is why 5,000 seeded items stay smooth.

**`ChipEditor` (801-860):** an `AutoInput` + Add button, the current values as removable chips, and up to 10 "quick add" chips from the pool not yet used.

**`Editor` (870-1328)** — the clip editor:
- Local state: `name`, `description`, `duration`, `t` (playhead), `playing`, `muted` (default true), `edit: ClipEdit`, and a `commitTimer` (880-887). Suggestion pools of all names/descriptions (889-895).
- Reset effect on `editingId` (898-910): copies item fields, `edit = item.edit ?? whole clip`, seeks to `inSec`, animates the panel with gsap unless `prefers-reduced-motion`.
- Playhead loop (913-926) + in/out looping.
- `commitEdit` / `liveEdit` (928-942): 350 ms debounce on the way to `updateItem`.
- Keyboard (945-1013), captured on `window` with `capture: true`, active only while an editor is open: **Esc** blurs an input or closes the editor; **Ctrl/Cmd+C** on an image item copies it to the OS clipboard (`copyItemImage`, 418-439 — draws to a canvas, `toBlob("image/png")`, `navigator.clipboard.write`); the keymap actions `editor.restart` (Ctrl+Shift+Space), `editor.playPause` (Ctrl+Space), `editor.screenshot` (F), `editor.seekBack5s/Fwd5s` (Ctrl+←/→), `editor.seekBackFrames/FwdFrames` (←/→, 3 frames at 30 fps) — defaults in [keymap.ts:242-242](../../src/shortcuts/keymap.ts#L242); **W/S** speed ±0.01× clamped to 0.25..4 (993-996); **Ctrl+A** moves In later (inward), **Ctrl+Shift+A** moves In earlier (outward) by `NUDGE = 0.05` s (997-1002); **Ctrl+D / Ctrl+Shift+D** the same for Out (1003-1009).
- Panel width (1035-1040): follows the clip's aspect (`autoW`) unless the user dragged the resize handle, in which case `useApp.inspectorW["lib-editor"]` wins (persisted in `localStorage bcv:inspectorW`, [appStore.ts:146-153](../../src/state/appStore.ts#L146)).
- Playback source (1018-1032): `rawSrc = itemSrc(...)`; `heavy` = >240 s or >80 MB; `playSrc = useSameOriginSrc(rawSrc, …)` which for non-heavy file-served sources fetches the bytes once and replays from a `blob:` URL (459-498; cached in `editorBlobCache`) so the canvas is not tainted and screenshots grab the literal on-screen frame; `resumeRef` (1023-1029) carries position/play-state across the `<video>` remount when the blob URL lands (the element is keyed by `src`, line 1153).
- Image branch (1099-1148): `<img>` stage, Fullscreen and Copy image buttons, `origin` facts (prompt, project, model, created).
- Video branch (1149-1240): `<video>` stage with mute button; transport readout (time / duration, In, Out, speed, Reset); `Timeline`; Take screenshot and Fullscreen buttons (`setFullscreen({ kind: "video", src, name, libraryItemId })` so the fullscreen overlay can screenshot too, [Fullscreen.tsx:44-48](../../src/media/Fullscreen.tsx#L44)); the hint line.
- Metadata (1242-1324): description `AutoInput` (multiline, commit on blur), `ChipEditor`s for categories and tags, `StarRow`, color dots, and facts: id (copy), size, dimensions·duration, and a `<details>` list of locations with copy-path buttons.

**`takeScreenshot` (504-703):** wraps `takeScreenshotInner` with a 5 s "STUCK at stage" watchdog and stage crumbs (`[shot] …` console logs). Inner: guard that the video has a frame; `grab(el)` draws the current frame to a canvas and `toBlob`s it — if the canvas is tainted `toBlob` throws and the function resolves `null` (532-543); then the **refetch path** (554-620): fetch the bytes into a same-origin blob URL, make an off-screen `<video>` (cached in `shotVidCache`), wait for metadata/canplay, seek to the target time, and — when `requestVideoFrameCallback` exists — wait until a frame within 0.15 s of the target has actually been **presented** (585-607; the comment at 588-591 calls this "the identical-screenshots bug, final form"); without it, seek twice and settle two animation frames. The PNG is ingested via `ingestExternal` under the **current canvas's** root with a random `s…` hash and `relKey: shot:<itemId>:<ts>:<rand>` (632-643), then `updateItem` marks it `mediaKind: "image"`, adds category `"screenshot"`, copies `origin` (645-649). If the source video is a node on the open canvas (found by `data.libraryItemId`, line 653), an image `asset` node is placed in a row to its right at the next free slot (653-697) through `cs.snapshot()` + `cs.mutate` (undoable). A `showShotProof` thumbnail flashes the exact captured pixels (444-457).

### 5.7 [Timeline.tsx](../../src/library/Timeline.tsx) — the trim timeline

**Purpose:** one `<canvas className="edit-timeline">` (height 64) showing the whole clip's waveform, the unused ends dimmed, two handles, a playhead, click-to-seek. Header [1-5](../../src/library/Timeline.tsx#L1). Only export: `Timeline` ([24](../../src/library/Timeline.tsx#L24)), used by `Editor`.

Props (9-19 + 36): `itemId`, `src`, `duration`, `inSec`, `outSec`, `currentTime`, `onScrub(t)`, `onEditLive(in, out)`, `onEditCommit()`, plus `durationSec`/`sizeBytes` forwarded to the peaks guard.

- Peaks effect (42-55): per `itemId`/`src`, call `getPeaks(...)`, store in `peaksRef`, redraw; a `dead` flag ignores late results after the clip changed.
- `draw` (57-106): sizes the canvas for `devicePixelRatio`, maps time → x (`xOf`), draws one bar every 2 px from the peak bucket at that fraction (brighter `#8e9bc4` inside [in,out], dim `#3a3f4e` outside; a flat 2-px line if no peaks), shades the unused ends, draws the two white handles with little caps, and the orange playhead. `useEffect(draw)` with no deps (109) redraws after every render — cheap on one small canvas.
- Pointer math (111-141): `timeAt(clientX)` → fraction × duration; `onPointerDown` captures the pointer and picks `in`/`out`/`seek` by an 8 px hit zone; `onPointerMove` calls `onScrub` or `onEditLive` with a 0.05 s minimum gap; `onPointerUp` commits only for handle drags (not seeks).

### 5.8 [waveform.ts](../../src/library/waveform.ts) — peaks via Web Audio

**Purpose:** turn a clip's audio into 640 numbers (0..1) for the timeline, cached per item. Header [1-6](../../src/library/waveform.ts#L1). Exports: `WAVE_BUCKETS = 640` ([10](../../src/library/waveform.ts#L10)) and `getPeaks(itemId, src, durationSec, sizeBytes)` ([12](../../src/library/waveform.ts#L12)).

How: (1) guard — clips over 240 s or 120 MB get an empty array immediately (line 13) so the app never decodes a huge file; (2) session caches `cache` and `inflight` (7-8) so the same item is decoded once and concurrent callers share the promise; (3) a `HEAD` request checks `content-length` (22-24; over 120 MB → empty array) and a second check after download (26; over 160 MB → empty array); (4) `new OfflineAudioContext(1, 1, 44100)` + `decodeAudioData(bytes)` (27-28) decodes the whole audio track into raw samples (mono channel 0); (5) the samples are split into 640 buckets and each bucket keeps its max absolute value, sampling every 4th sample for speed (30-40); (6) normalized so the loudest bucket is 1.0 ("quiet clips still show shape", 42-44); (7) on any failure (no audio track, undecodable container) a flat line of 0.06 is cached instead (47-50) so the timeline still renders.

**Note:** this fetches and decodes the *whole* clip's audio in memory — hence the size guards. Decoding happens in the webview (WebView2), not in Rust.

### 5.9 [AutoInput.tsx](../../src/library/AutoInput.tsx) — autocomplete input

**Purpose:** an `<input>` or `<textarea>` with a tiny substring-match dropdown, because names/tags/categories repeat constantly across a big library ([1-6](../../src/library/AutoInput.tsx#L1)). Export: `AutoInput` ([28](../../src/library/AutoInput.tsx#L28)). Used by Toolbar (search), ChipEditor, Editor (name, description).

Props (9-21): `value`, `onChange`, `onCommit?` (fires on blur), `suggestions`, `placeholder`, `multiline`, `className`, `tokenMode` (complete only the last whitespace-separated token — search-bar mode), `inputRef`, `onEnter`.

Logic: the `probe` is the whole value or the last token (44); a leading `@`/`#` is stripped before matching (46) so `@pro` matches category `product`; up to 6 matches that contain the probe and are not already equal to it (47-52); the list is open after focus/typing and closes on outside pointerdown (56-63). `accept` (65-74) in token mode rewrites `head + prefix + suggestion + " "`, keeping the `@`/`#`. Keys (76-103): ↑/↓ move the highlight, Tab/Enter (single-line) accept, Esc closes (and stops propagation so the editor's Esc does not also fire); plain Enter on a single-line input calls `onEnter` and blurs. Suggestions are buttons that accept on `pointerdown` with `preventDefault` so the input does not blur first (131-134). CSS: `.auto-wrap`, `.auto-pop`, `.hi` ([styles.css:803-813](../../src/styles.css#L803)).

### 5.10 [StarRow.tsx](../../src/library/StarRow.tsx) — ★★★★★

**Purpose:** five star buttons. Export `StarRow({ value, onChange?, size })` ([5](../../src/library/StarRow.tsx#L5)). Without `onChange` the buttons are disabled (read-only). Clicking the current value clears to 0 ([24](../../src/library/StarRow.tsx#L24)); `stopPropagation` keeps the click from selecting the card. Used by Toolbar (`minStars`), Card, Editor. CSS `.star-row` ([styles.css:689-693](../../src/styles.css#L689)).

### 5.11 [exporter.ts](../../src/library/exporter.ts) — Export B-Rolls

**Purpose:** write the bucket's clips into a folder: untouched → byte copy; edited → real-time re-render. Header [1-11](../../src/library/exporter.ts#L1).

| Export | What | Callers |
| --- | --- | --- |
| `ExportProgress` ([20-24](../../src/library/exporter.ts#L20)) | `{ total, done, current }` | store, Toolbar |
| `pickExportFolder()` ([26](../../src/library/exporter.ts#L26)) | native dialog; browser returns `"downloads"` | `exportBrolls` |
| `exportItems(items, roots, destDir, onProgress)` ([126](../../src/library/exporter.ts#L126)) | the loop; returns `{ exported, failed }` | `exportBrolls` |

Internals: `joinOut` (32) joins with the folder's separator; `extOf` (37) keeps the original extension; `downloadBlob` (41) is the browser fallback; `hasRealEdit` (119-124) is true when speed ≠ 1 or In > 0.01 s or Out < duration − 0.01 s; `uniqueName` (135-141) appends `-2`, `-3`… on case-insensitive clashes.

**`renderEdited(src, item)` (51-117)** — the answer to "MediaRecorder or canvas?": **both**. It creates an off-DOM `<video>` (`crossOrigin = "anonymous"` at line 55 so drawing it to the canvas does not taint it; not muted; `preservesPitch`), waits for metadata, makes a `<canvas>` of the video's size, and `canvas.captureStream(30)` gives a video track (70). It then routes the element's audio through an `AudioContext` → `createMediaElementSource(video)` → `createMediaStreamDestination()` and adds that audio track to the stream (72-81) — the comment says "nothing hits the speakers", because once an element is connected to a media-element source node its sound no longer goes to the default output. A `MediaRecorder` is created with the best supported mime (`vp9,opus` → `vp8,opus` → `webm`) at 12 Mbit/s (83-86). Then: seek to `inSec`, set `playbackRate = speed`, wait for `seeked` (91-93); `rec.start(250)` (a chunk every 250 ms), a `requestAnimationFrame` loop draws the current frame to the canvas (95-102), `video.play()`, and a 40 ms poll waits until `currentTime >= outSec − 0.03` or `ended` (104-110); pause, stop the paint loop, `rec.stop()`, await `onstop`, and return the concatenated `Blob` (111-116). It is **real time**: a 10-second trim takes ~10 s wall clock, which is why the UI shows progress. Output is always `.webm`.

The non-edited branches: `mediaBlobKey` items are written from the blob store (`writeFile(new Uint8Array(await blob.arrayBuffer()))`, 156-162) — my reading of line 160: this branch always names the file `<name>.webm`, even when the app-owned item is an *image* (a screenshot, a migrated gallery image, a take opened in the editor), so such an image in the bucket comes out as PNG/JPEG bytes with a `.webm` extension; disk items use `copyFile(copyAbs, joinOut(...))` (163-166) where `copyAbs` is the location's `absPath` or `absolutePath(root, relPath)` for fs roots; canvas-root locations without `absPath` have no source and throw "no source to copy" (168). In the browser everything becomes a download.

### 5.12 [canvasBridge.ts](../../src/library/canvasBridge.ts) — Canvas → Library

**Purpose:** the "Send to Library" context-menu action ([1-7](../../src/library/canvasBridge.ts#L1)). One export: `sendToLibrary(nodeId)` ([17](../../src/library/canvasBridge.ts#L17)), called from [FlowCanvas.tsx:329](../../src/canvas/FlowCanvas.tsx#L329). Trace in §4.7. It imports `stat` from `@tauri-apps/plugin-fs` ([8](../../src/library/canvasBridge.ts#L8)) — one of the nine files that touch Tauri directly (so the `platform.ts` header's "the ONLY file that talks to Tauri" claim is stale).

Three branches (Phase 5): `genVideo` (one record read to fingerprint the stored bytes, then a **reference** — `mediaBlobKey: genvid:<id>`, `posterKey` — no `libmedia:` copy), `asset` video on desktop (`statFile` + fingerprint the real file; **no copy**; `absPath` location; the poster by reference), and `asset` video in browser/ephemeral (fetch the session blob URL and store the bytes — the named rule-7 exception). Anything else returns silently. Errors are caught and toasted. Both this door and `openMediaEditor` now identify a clip by the fingerprint of its stored bytes, so one clip is one `br_…` item whichever door opened it; `stat` comes from `platform.statFile` (the header's "the ONLY file that talks to Tauri" claim holds again for this file).

**"How is the node kept in sync?"** Honest answer from the code: there is **no live sync**. The link is the `libraryItemId` field on the node's `data` (written by `addItemToCanvas`, `openMediaEditor`, and `takeScreenshot`; it is not a named field on `AssetNodeData` in `src/types.ts` — it slips through the interface's `[key: string]: unknown` index signature ([types.ts:151](../../src/types.ts#L151)) and is read through casts everywhere. Side note: `AssetNodeData` does have a named `contentHash?` field, commented "Content hash for dedupe/provenance (Media Plane, Phase 5/12). Unused today." ([types.ts:149-150](../../src/types.ts#L149)) — the Library does not use it; I found no reader or writer in `src/`). What uses it: `openMediaEditor` opens the existing library item instead of re-ingesting ([openMediaEditor.ts:45-48](../../src/canvas/openMediaEditor.ts#L45)); `RenameBar` pushes a node rename to `updateItem(libId, { name })` ([RenameBar.tsx:24-25](../../src/canvas/RenameBar.tsx#L24)); `takeScreenshot` finds the source node by it; the fullscreen overlay carries it so F can screenshot. Library-side edits (tags, trims, renames in the editor) do **not** flow back to the node. Since Phase 5 `sendToLibrary` stamps `libraryItemId` on the node too (so a later double-click is instant and both doors agree).

### 5.13 [ToolsRail.tsx](../../src/canvas/ToolsRail.tsx) — the rail and the embedded library

**Purpose:** the slim vertical icon strip at the right edge of the canvas/docs views, and the canvas's embedded Library panel ([1-8](../../src/canvas/ToolsRail.tsx#L1)).

| Export | What | Mounted by |
| --- | --- | --- |
| `ToolsRail({ host })` ([18](../../src/canvas/ToolsRail.tsx#L18)) | two buttons: Library toggle (`useApp.libOpen[host]` via `setLibOpen`) and Terminal toggle with unseen-error badge | `BrollCanvasApp` with `host="canvas"` ([83](../../src/BrollCanvasApp.tsx#L83)); `DocsView` with `host="docs"` ([917](../../src/docs/DocsView.tsx#L917)) |
| `CanvasLibPanel()` ([46](../../src/canvas/ToolsRail.tsx#L46)) | the canvas's embedded library: an `<aside className="canvas-lib">` with a drag-resize handle (width in `inspectorW["canvaslib"]`, default 520, clamped 340..70 % of window) wrapping `<LibraryView embed={{ mode: "canvas", onDouble: addItemToCanvas, menuExtras }}>` | `BrollCanvasApp` ([81](../../src/BrollCanvasApp.tsx#L81)), as a flex sibling of `.canvas-stage` so opening it shrinks the canvas (comment 109-111) |

The **`host` param** simply selects which flag in `appStore.libOpen = { canvas, docs }` ([appStore.ts:62](../../src/state/appStore.ts#L62), default `{ canvas: false, docs: true }` at line 117) the button toggles and which title it shows. The docs panel itself is rendered by `DocsView` ([902-915](../../src/docs/DocsView.tsx#L902)) with `mode: "docs"` and an `onPick` that assigns the clicked clip to the armed b-roll mark (chapter 12); `CanvasLibPanel` renders the canvas one.

Internals: `specOf(item)` (22-38) builds a `FrameSpec` (name, absolute path from the first resolvable location, `blobKey`, `posterKey`, size); `addItemToCanvas(item)` (40-80) — §4.8; `menuExtras` (142-151) add "Add to canvas" and, for images, "Set as START/END frame" and "Add as ingredient" for the selected generators via `assignFrameFromSpec` ([frameAssign.ts:73](../../src/canvas/frameAssign.ts#L73), chapter 06/10 — the helper moved out of the deleted `LeftPanel.tsx` in Phase 0).

CSS for the embed trims: `.library-view.embed` hides Export bucket/JSON, colors and notes and narrows the sidebar ([styles.css:1866-1889](../../src/styles.css#L1866) — note the sidebar width is set twice, 168 px at line 1866 and then 152 px at line 1884; the later rule wins); `.canvas-lib` at [1858](../../src/styles.css#L1858).

### 5.14 The manifest contract (formerly `docs/LIBRARY_FORMAT.md`, removed in Phase 0)

`docs/LIBRARY_FORMAT.md` no longer exists (it went with the other stale docs in Phase 0 — see the Migration log in chapter 17, [17-kernel-and-plugins.md](17-kernel-and-plugins.md)); the contract for `.broll-library.json` is described here, in one place:

- **Shape** — `LibraryManifest` ([types.ts:106-131](../../src/library/types.ts#L106)): `schema: "broll-library"`, `version: 1`, `updatedAt`, and `items` keyed by id, each with `id`, `hash`, `size`, `relPaths[]` (forward-slash paths relative to the manifest's folder — several if the same bytes sit in several places inside that root), `name`, `description`, `categories`, `tags`, `stars`, `color`, `durationSec?`, `width?`, `height?`, `edit?`, `addedAt`, `updatedAt`. Built by `toManifest` ([libraryCore.ts:147](../../src/library/libraryCore.ts#L147)), read back by `parseManifest` ([libraryCore.ts:178](../../src/library/libraryCore.ts#L178)), which refuses anything whose `schema` is not `"broll-library"`.
- **Ids** — `br_` + the first 16 hex characters of SHA-256 over head (≤128 KB) + tail (≤128 KB) + the 8-byte size (§5.2, §5.3), i.e. the size → partial-hash cascade that duplicate finders use. Same bytes anywhere ⇒ same id, so a folder copied together with its sidecar re-attaches to the same items on another machine (`mergeScan` adoption, §5.2).
- **Rules for consumers** — `edit` is non-destructive (`inSec`/`outSec`/`speed` are numbers to apply at export time, e.g. ffmpeg `-ss/-to` plus `setpts/atempo`); a file missing from every `relPaths` entry is *offline metadata*, not an error; unknown fields must be ignored so the app can add fields later; the manifest never carries `mediaKind`, `origin`, `posterKey`, `mediaBlobKey` or `missing` (app-local, §5.2), nor the `libmedia:<id>` keys for canvas-sent bytes.
- **When it is written** — right after every scan (`runScan`), 1.5 s after the last metadata edit per root (`scheduleManifest`), and on Export JSON (`exportManifests`); never for canvas roots, never in the browser (§4.1, §4.2, §5.5). Note that **Export B-Rolls** applies edits only to the **bucket**, not to every edited clip (§4.6).
- **Local persistence** — the `broll-library` IndexedDB (§5.4) is only a mirror for instant startup; the sidecars are the portable copy.

### 5.15 [tests/library.test.ts](../../tests/library.test.ts) — what is proven

Run with `npm test` (vitest, node environment, `tests/**/*.test.ts` per [vite.config.ts](../../vite.config.ts)). I ran it: **14 tests pass** (re-run by the verifier with `npx vitest run tests/library.test.ts`: 14/14 pass). Only `libraryCore.ts` is tested — no I/O, no store, no React:

- ids & names ([24-33](../../tests/library.test.ts#L24)): `buildId` keeps 16 hex; `isVideoFile` is case-insensitive; `filenameStem` strips folder + extension.
- mergeScan ([35-73](../../tests/library.test.ts#L35)): identical bytes in two roots → one item with two locations, named by the first sighting; a vanished file → `missing: true` with tags/stars kept, and it revives at a new path; `dropRoot` deletes single-home items, keeps second-home items, keeps `mediaBlobKey` items.
- manifest round-trip ([75-100](../../tests/library.test.ts#L75)): a fresh library with a different root id adopts name/tags/stars/color from the parsed manifest; a manifest lists only its root's items with correct `relPaths`.
- filters ([102-131](../../tests/library.test.ts#L102)): query, tags (AND), `minStars` + `stars` sort, root, colors.
- grammar & edits ([133-167](../../tests/library.test.ts#L133)): `parseQuery`; `applyFilters` honors `@`/`#`; `edit` survives the manifest round-trip; `sanitizeFilename`.
- canvas-sent clips ([169-187](../../tests/library.test.ts#L169)): sending the same bytes twice = one item, one location; a canvas clip matching a scanned file merges into the same item.

Not covered by tests: scanning/fingerprinting, IndexedDB persistence, the store's orchestration, canvas-root lifecycle, export rendering, waveform, the UI.

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Other end owned by |
| --- | --- | --- |
| Library → canvas blob store | `getStorage().getPoster/setPoster` with `libposter:`/`libmedia:` keys ([libraryStore.ts:156,487,493](../../src/library/libraryStore.ts#L156)); `posterUrls` cache (`getPosterUrl`, `peekPosterUrl`, `primePosterUrl`, `usePosterUrl`) | chapter 04 (storage), chapter 08 (posterUrls) |
| Library → probe pipeline | `probeAndPoster(src, "video")`, `IngestQueue(2)` | chapter 08 |
| Library → platform | `isTauri`, `toMediaSrc` ([platform.ts:18,22](../../src/platform/platform.ts#L18)); direct `@tauri-apps/plugin-fs` / `plugin-dialog` calls in `libraryFs.ts`, `exporter.ts`, `canvasBridge.ts` | chapter 03 |
| Library → app store | `useApp`: `toast`, `openCtxMenu`, `setFullscreen`, `inspectorW`/`setInspectorW`, `view`, `libOpen`/`setLibOpen` | chapter 06 / 14 |
| Library → projects | `useProjects.activeId` (sidebar filter, canvas-root stamp, `origin.projectName`) | chapter 13 / 14 |
| Library → terminal | `log("library", …)` ([terminalStore.ts:96](../../src/terminal/terminalStore.ts#L96)) | chapter 09 |
| Library → keymap | `matchesKey(e, "editor.*")` | chapter 15 |
| Library → canvas store | `takeScreenshot` places an image node via `canvasStore.snapshot()/mutate()`; `ToolsRail.addItemToCanvas` likewise; `getRf().screenToFlowPosition`, `cascadeFrom` | chapter 04 / 05 |
| Canvas → Library | `sendToLibrary(nodeId)` from the node context menu ([FlowCanvas.tsx:329](../../src/canvas/FlowCanvas.tsx#L329)); `openMediaEditor(node)` → `ingestExternal` + `openEditor` ([openMediaEditor.ts:28](../../src/canvas/openMediaEditor.ts#L28)); `RenameBar` → `updateItem` | chapter 05 / 07 |
| Controller → Library | `pruneCanvasRoots` on project enter ([controller.ts:130](../../src/state/controller.ts#L130)); `retargetCanvasRoot` / `purgeCanvasRoot` on canvas delete ([controller.ts:221-217](../../src/state/controller.ts#L221)) | chapter 04 |
| Docs → Library | `<LibraryView embed={{ mode: "docs", onPick }}>` ([DocsView.tsx:904](../../src/docs/DocsView.tsx#L904)); `ClipCard` reads `items`/`roots` + `itemSrc` for poster/hover ([DocsView.tsx:572-579](../../src/docs/DocsView.tsx#L572)); `canvasBuilder.brollSpecs` reads `items`/`roots` to build B-Roll canvases ([canvasBuilder.ts:269-273](../../src/docs/canvasBuilder.ts#L269)); `downloadJson` reused for document export | chapter 12 |
| Shortcuts → Library | Esc cascade: close editor, then close the canvas/docs library panel ([useShortcuts.ts:39-41](../../src/shortcuts/useShortcuts.ts#L39)) | chapter 15 |
| Fullscreen → Library | `takeScreenshot` via dynamic import when `fullscreen.libraryItemId` is set ([Fullscreen.tsx:44-48](../../src/media/Fullscreen.tsx#L44)) | chapter 06 |
| Settings → Library | `purgeOffline`, `resetLibrary`, `seedFake(5000)`; factory reset deletes the `broll-library` DB ([SettingsView.tsx:74,98-105](../../src/docs/SettingsView.tsx#L74)) | chapter 13 |
| Top bar → Library | `setView("library")` ([TopBar.tsx:41](../../src/canvas/TopBar.tsx#L41)) mounts `<LibraryView />` ([BrollCanvasApp.tsx:85](../../src/BrollCanvasApp.tsx#L85)) | chapter 06 |

Events/listeners the Library installs on `window`: the editor keydown (capture) while `editingId` is set; the type-anywhere keydown (capture) — installed whenever any `LibraryView` (tab or embed) is mounted and no editor is open, but it returns early unless `useApp.getState().view === "library"` ([LibraryView.tsx:1316](../../src/library/LibraryView.tsx#L1316)), so it only *acts* on the Library tab; `AutoInput`'s outside-pointerdown; `Grid`'s resize/scroll/`ResizeObserver`.

---

## 7. System design view

**Patterns, with evidence:**

- **Core / IO / store / view split.** `libraryCore.ts` ("pure brain — no IO, no store, fully unit-tested", [libraryCore.ts:2](../../src/library/libraryCore.ts#L2)), `libraryFs.ts` ("all the library's IO", [libraryFs.ts:2](../../src/library/libraryFs.ts#L2)), `libraryStorage.ts`, `libraryStore.ts` ("components render from here and call in", [libraryStore.ts:2-3](../../src/library/libraryStore.ts#L2)), `LibraryView.tsx`. The payoff is visible in the test file: every rule about dedupe, missing, manifests and filters is tested without a disk or a browser. The cost: the store has to thread data between the layers by hand (scan → manifest → merge → persist → probe).
- **Content addressing.** Ids from bytes, not paths ([types.ts:5-8](../../src/library/types.ts#L5)). What it buys: free dedupe across roots and across the canvas bridge, rename/move survival, portable manifests keyed by id. What it costs: a scan must read part of every file (hence the partial hash), and app-generated items need pseudo-hashes.
- **Catalog, don't move** ([types.ts:9-10](../../src/library/types.ts#L9)) — the Library never writes inside a root except the sidecar. It protects the user's folder layout and makes "Remove directory" safe ("files stay on disk", sidebar title at [LibraryView.tsx:162](../../src/library/LibraryView.tsx#L162)).
- **Sidecar manifests + local mirror.** Two copies of the metadata with different jobs: IndexedDB for instant startup, the sidecar for portability (§5.14). Writes to the sidecar are **debounced** (1.5 s) so typing a description does not hammer the disk, and done eagerly after a scan.
- **Bounded worker pool.** `IngestQueue(2)` for probes ("decoders are expensive", [ingestQueue.ts:2](../../src/media/ingestQueue.ts#L2)) keeps the UI responsive when 500 files land at once; cards "hydrate" (fill in posters) as results arrive.
- **Virtualization + pure layout math.** The grid renders only on-screen tiles and computes positions arithmetically ([LibraryView.tsx:705-751](../../src/library/LibraryView.tsx#L705)); `Card` is `React.memo` and subscribes to per-item booleans (`selectedId === item.id`) so one hover does not re-render 5,000 cards.
- **Non-destructive editing.** `ClipEdit` is data; the exporter applies it (§5.14). Protects the originals; costs a real-time re-render on export.
- **Embed via context.** The same `LibraryView` serves three hosts; behaviour differences are injected through `LibraryEmbedCtx` (`onPick`, `onDouble`, `menuExtras`) rather than three copies of the UI. Trade-off: one global `filters` object is shared, so embeds reset it on mount.
- **Dependency inversion at the seams.** The Library talks to storage through `getStorage()` (an adapter interface, [storage.ts:15](../../src/storage/storage.ts#L15)), to files through `libraryFs.ts` with an `isTauri` switch, and the controller reaches the Library through **dynamic `import()`** ([controller.ts:130,201](../../src/state/controller.ts#L130)) to avoid import cycles and keep the Library out of the boot path.
- **Explicit canvas-root lifecycle.** Rather than letting virtual roots rot, the controller calls `prune/retarget/purge` at the exact moments canvases are opened or deleted (comment at [libraryStore.ts:73-75](../../src/library/libraryStore.ts#L73)).

**What the design protects:** scan speed on multi-GB folders (partial hash, sequential IPC but small reads); UI responsiveness (probe pool, debounce, virtualization); user data (never moves files, keeps metadata for missing files, sidecars survive DB loss); offline behaviour (everything is local — no network anywhere in this chapter).

**How to extend it:**

- *Add a new metadata field (say `location`):* add to `LibraryItem` ([types.ts:73](../../src/library/types.ts#L73)) and, if it should travel, to `LibraryManifest.items` ([types.ts:110](../../src/library/types.ts#L110)), `toManifest` ([libraryCore.ts:156](../../src/library/libraryCore.ts#L156)) and `mergeScan`'s adoption block ([libraryCore.ts:96](../../src/library/libraryCore.ts#L96)); render/edit it in `Editor` ([LibraryView.tsx:1199](../../src/library/LibraryView.tsx#L1199)); add a filter in `LibraryFilters`/`applyFilters` if needed; add a test.
- *Add a new media extension:* `VIDEO_EXTS`/`IMAGE_EXTS` ([libraryCore.ts:17-19](../../src/library/libraryCore.ts#L17)) — that is the only place.
- *Add a new root kind (e.g. a cloud bucket):* `LibraryRoot.kind`, a new branch in `scanRoot`/`itemSrc`/`readRootManifest`, and skip rules wherever `kind === "canvas"` is tested (sidebar, `scheduleManifest`, `rescanRoot`, exporter). Nothing in the manifest schema needs to change (§5.14).
- *Add a new editor shortcut:* add an `editor.*` row in [keymap.ts:242](../../src/shortcuts/keymap.ts#L242) and a `matchesKey` branch in the editor's keydown ([LibraryView.tsx:926](../../src/library/LibraryView.tsx#L926)) and, if it should work fullscreen, in `Fullscreen.tsx`.

---

## 8. Things that trip people up

- **Stale header comment and README.** [LibraryView.tsx:9-10](../../src/library/LibraryView.tsx#L9) and [README.md:77-78](../../README.md#L77) say "Space play · A/D pull In/Out inward · Shift+A/D push outward · type = rename". The code uses **Ctrl+Space** (keymap default), **Ctrl+A/D** and **Ctrl+Shift+A/D** (lines 997-1009), and there is **no type-to-rename**: `nameRef` is created (878) and passed to the name input (1090) but nothing focuses it on typing. The hints line in the UI (1237) is the accurate one. README also says "Click a card to edit … in the right panel" and "letterboxed at max size" ([README.md:65-66](../../README.md#L65); now single click = ring, double click = editor, and tiles use the clip's own aspect — comment at [LibraryView.tsx:347](../../src/library/LibraryView.tsx#L347)), and "Export B-Rolls renders every edited clip" ([README.md:83](../../README.md#L83); now only the bucket).
- **The Library is less self-contained than the old docs claimed.** Besides the poster blob store, the probe pipeline and the formatting utils it also uses `appStore`, `projectsStore`, `terminalStore`, `IngestQueue`, `posterUrls`, `SizeCtl`, `keymap`, `canvasStore`, `rfInstance` and `frameAssign.assignFrameFromSpec`. And `platform.ts` is not the only Tauri file (its header still says so): `libraryFs.ts`, `exporter.ts`, `canvasBridge.ts` import `@tauri-apps/*` directly.
- **`scanProgress` is never filled.** The sidebar reads it ([LibraryView.tsx:168](../../src/library/LibraryView.tsx#L168)) and `resetLibrary` resets it, but no action writes `found`/`done`. Scan feedback actually comes from the `scanning` text map. `probing` is counted but no UI reads it.
- **Deletions that do not reach IndexedDB (my reading of the code; I did not run the app to confirm).** `purgeOffline` ([403-408](../../src/library/libraryStore.ts#L403)) and `resetLibrary` ([411-414](../../src/library/libraryStore.ts#L411)) only change the in-memory map; neither calls `deleteItems`/`deleteRoot`, and `persistItems` only `put`s. After a restart, `init` → `loadLibrary()` brings the rows back. Likewise `removeRoot` calls `dropRoot` and `dbDeleteRoot` but never `deleteItems` for the items `dropRoot` discarded, so they reload as items whose only location points at a root that no longer exists (they would show under "All directories", not marked missing, with no playable source). Only `purgeCanvasRoot` deletes item rows. Factory reset in Settings deletes the whole DB, which is why that one works.
- **`init` is lazy.** The Library loads when the first `LibraryView` mounts, not at boot. Because `libOpen.docs` defaults to true, opening the Docs tab or the canvas panel mounts it; the bare `LibraryEditor` on the canvas does not call `init`.
- **Embeds reset the global filters.** Opening the canvas panel sets `mediaKind: "image"`, the docs panel sets `"video"`, and both clear `query`/`rootId`/`showOffline` ([LibraryView.tsx:1294-1346](../../src/library/LibraryView.tsx#L1294)) — on the same `filters` the main tab uses.
- **Pseudo-hashes.** Only scans and `sendToLibrary` use real content hashes. `openMediaEditor` uses `c` + a djb-style hash of `blobKey ?? path ?? node.id` ([openMediaEditor.ts:55](../../src/canvas/openMediaEditor.ts#L55)) — deterministic per node identity, not per bytes; `takeScreenshot` uses a random `s…` ([LibraryView.tsx:635](../../src/library/LibraryView.tsx#L635)) so screenshots never dedupe; gallery migration uses `pub:<blobKey>` with a `newId("item")` id. `buildId` still prefixes `br_`, so `br_c…`/`br_s…` ids exist.
- **Manifest adoption is first-sighting-only.** If an id already exists in the library, a second root's manifest metadata for it is ignored ([libraryCore.ts:79-93](../../src/library/libraryCore.ts#L79)).
- **Manifest does not carry everything.** `mediaKind`, `origin`, `posterKey`, `mediaBlobKey` are local-only. A new machine re-derives `mediaKind` from the extension and re-probes posters.
- **`dropRoot` vs `purgeCanvasRoot` differ on app-owned items.** `dropRoot` keeps items with `mediaBlobKey` (test at [library.test.ts:71](../../tests/library.test.ts#L71)); `purgeCanvasRoot` deletes them unless an untyped `global` flag is set — and nothing sets it.
- **Browser mode ≠ desktop.** Roots are session-only and `ephemeral`; manifests are read but never written; export = downloads; `for await … handle.entries()` is Chromium-only.
- **Windows paths.** `relPath` is always `/`-separated; `absolutePath` re-joins with `\` when the root path contains a backslash ([libraryCore.ts:252-257](../../src/library/libraryCore.ts#L252)). `sendToLibrary` stores `relKey` with forward slashes but `absPath` as-is ([canvasBridge.ts:59-60](../../src/library/canvasBridge.ts#L59)).
- **Export is real-time and `.webm` only.** A 60-second edited clip takes ~60 s and comes out as VP9/VP8 webm, not the original container. Untouched clips keep their original bytes and extension.
- **Tainted canvas.** Screenshots of file-served media fail on the first `toBlob` and go through the refetch path; the editor pre-fetches small files into a `blob:` URL precisely to avoid that. Files over 80 MB stream directly (and over 150 MB / 240 s cannot be screenshotted).
- **Asset protocol scope is `**`.** Any path can be streamed and read — convenient, and the reason the Library can play files from anywhere; it is also a broad permission (chapter 03).
- **Double-clicking an *assigned* clip card inside a document opens nothing.** `ClipCard` in [DocsView.tsx:587](../../src/docs/DocsView.tsx#L587) calls `useDocs.getState().openLibPlayer(itemId)`, which only sets `docsStore.libPlayer` ([docsStore.ts:705](../../src/docs/docsStore.ts#L705)); I grepped `src/` and found no component that reads `libPlayer`. The docs tab's *embedded library tiles* do open the editor, because the docs embed renders `<Editor />` ([LibraryView.tsx:1347](../../src/library/LibraryView.tsx#L1347)). Chapter 12 owns `docsStore`.
- **App-owned images export with a `.webm` name.** The `mediaBlobKey` branch of `exportItems` hard-codes the `webm` extension ([exporter.ts:160](../../src/library/exporter.ts#L160)); screenshots and migrated gallery images are `mediaBlobKey` items too (my reading — I did not run an export to confirm).
- **The capability file grants more than the Library uses.** `fs:allow-mkdir` and `fs:allow-read-file` are in [capabilities/default.json](../../src-tauri/capabilities/default.json), but nothing in `src/library/` calls `mkdir` or `readFile`.
- **`hoverv` CSS lives at [styles.css:782-788](../../src/styles.css#L782)**, and the `Card`'s hover video is only mounted while hovered — if hover-play "does nothing", check `item.missing`, `mediaKind`, and whether `itemSrc` returned `null` (unknown root).

---

## 9. Check yourself

1. **Why is the id `br_` + 16 hex of a SHA-256 over head + tail + size, instead of a hash of the whole file?** — Speed: only 256 KB is read per file regardless of size; encoded video diverges early so identical head+tail+size means identical file in practice ([libraryCore.ts:2-7](../../src/library/libraryCore.ts#L2), §5.14).
2. **The same video exists in `C:\A` and `D:\B`, both added as roots. How many items, how many locations?** — One item, two locations (`mergeScan` step 2; test at [library.test.ts:36](../../tests/library.test.ts#L36)).
3. **You delete a file from a root and rescan. What happens to its stars?** — Kept. The item loses that location; with zero locations it becomes `missing: true` and is hidden unless "Show offline" ([libraryCore.ts:118-121](../../src/library/libraryCore.ts#L118)).
4. **When is `.broll-library.json` written?** — Right after every scan (`runScan`), 1.5 s after the last metadata edit per root (`scheduleManifest`), and on "Export JSON" (`exportManifests`). Never for canvas roots, never in the browser.
5. **What is a canvas root and what removes it?** — A virtual `LibraryRoot` with `kind: "canvas"`, `path: canvas://<id>`; removed by `purgeCanvasRoot` (canvas deleted, or `pruneCanvasRoots` on project enter finds its canvas gone) or merged by `retargetCanvasRoot` (safe delete).
6. **Where do the library's poster and media bytes live?** — In the canvas database's `posters` blob store via `getStorage().setPoster`, keys `libposter:<id>` and `libmedia:<id>`; the `broll-library` DB holds only `items` and `roots`.
7. **How does the waveform get computed?** — `getPeaks` fetches the bytes, decodes the audio with `OfflineAudioContext.decodeAudioData`, keeps the max of each of 640 buckets, normalizes, caches; big clips get an empty array, undecodable ones a flat line.
8. **Is trimming destructive?** — No. In/Out/speed are a `ClipEdit` object saved on the item (and in the manifest). Only Export renders a new `.webm`; the source is never touched.
9. **How does an edited clip get exported — MediaRecorder or canvas?** — Both: an off-screen `<video>` is painted onto a `<canvas>` whose `captureStream(30)` plus the element's audio (routed through `AudioContext`) are recorded by `MediaRecorder` in real time ([exporter.ts:51-117](../../src/library/exporter.ts#L51)). Untouched clips are `copyFile`d.
10. **Why does the canvas embed not render its own `<Editor />`?** — `LibraryView` skips it for `embed.mode === "canvas"` ([LibraryView.tsx:1347](../../src/library/LibraryView.tsx#L1347)); instead `BrollCanvasApp` mounts `<LibraryEditor />` inside `.canvas-stage` so the editor floats over the canvas and also serves double-clicks on nodes via `openMediaEditor`.
