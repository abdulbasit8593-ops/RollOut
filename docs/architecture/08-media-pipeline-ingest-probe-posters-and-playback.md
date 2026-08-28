# Chapter 08 — The media pipeline: ingest queue, probing, posters, object URLs, and how video/images are displayed without killing performance

> **Files covered:** [`src/media/probe.ts`](../../src/media/probe.ts) · [`src/media/ingestQueue.ts`](../../src/media/ingestQueue.ts) · [`src/media/posterUrls.ts`](../../src/media/posterUrls.ts) · [`src/media/gridPlace.ts`](../../src/media/gridPlace.ts) · [`src/media/SizeCtl.tsx`](../../src/media/SizeCtl.tsx) · [`src/media/Fullscreen.tsx`](../../src/media/Fullscreen.tsx) · [`src/platform/platform.ts`](../../src/platform/platform.ts) (`toMediaSrc`, `filterMedia`, `pickMediaFiles`, `listenForOsFileDrops`) · [`src/utils/format.ts`](../../src/utils/format.ts) · [`src/state/controller.ts`](../../src/state/controller.ts) (ingestion section) · [`src/preview/displayable.ts`](../../src/preview/displayable.ts) · [`src/preview/HoverPreview.tsx`](../../src/preview/HoverPreview.tsx) · [`src/preview/PlayerModal.tsx`](../../src/preview/PlayerModal.tsx) · [`src/canvas/nodes/AssetNode.tsx`](../../src/canvas/nodes/AssetNode.tsx) · [`src/canvas/nodes/GenVideoNode.tsx`](../../src/canvas/nodes/GenVideoNode.tsx) · [`src/canvas/LodContext.tsx`](../../src/canvas/LodContext.tsx) · [`src/storage/storage.ts`](../../src/storage/storage.ts) (`getPoster`/`setPoster`) · [`tests/format.test.ts`](../../tests/format.test.ts) · [`tests/gridPlace.test.ts`](../../tests/gridPlace.test.ts)
>
> **Read this after:** chapters 01, 03, 04, 05   **Time to read:** ~45 min

---

## 1. What this part is for (plain words)

When you drag a video file from Windows Explorer onto the canvas, the app has to do a lot of quiet work before you see a nice thumbnail card. It has to learn what kind of file it is, find out how long the video is and how big the picture is, grab one frame to use as a thumbnail, save that thumbnail so it is still there tomorrow, and then show it on the card. It has to do all of this for *hundreds* of files at once without freezing the window. And later, when you hover a card or open it fullscreen, it has to play the real file without keeping hundreds of video decoders alive at the same time.

This chapter is the story of that work. It follows one media file from "the operating system hands us a path" to "a card shows a thumbnail and hovering plays it", and it explains every rule the code uses to keep the canvas fast.

---

## 2. Words you need to know first

- **path** — a text string that says where a file lives on disk, like `C:\clips\shot_01.mp4`. A path is *not* something a web page can load directly.
- **URL** — a text string a web page *can* load, like `https://…`, `blob:…`, or `http://asset.localhost/…`. A path has to be turned into a URL before an `<img>` or `<video>` element can use it.
- **webview** — the embedded browser window that Tauri gives us. On Windows this is **WebView2**, which is Microsoft Edge's engine (Chromium). All our React code runs inside it. See chapter 03.
- **asset protocol** — Tauri's special URL scheme for reading local files from inside the webview. Turned on in [`tauri.conf.json:23-26`](../../src-tauri/tauri.conf.json#L23). The JS helper `convertFileSrc(path)` turns a disk path into such a URL.
- **blob** — a chunk of raw bytes held in memory by the browser (a `Blob` object). It has a size and a MIME type (like `image/jpeg`) but no name or path.
- **object URL / blob URL** — a temporary URL (looks like `blob:http://localhost:5173/3f2a…`) made with `URL.createObjectURL(blob)`. It points at a blob in memory. It only works inside the page that made it, and it dies when the page closes (or when you call `URL.revokeObjectURL`). If you keep making new ones for the same blob without revoking them, you leak memory — which is why this app *caches* them (one per key, kept for the whole session).
- **ArrayBuffer** — the lowest-level "box of bytes" in JavaScript. A `Blob` can be turned into an `ArrayBuffer` (`await blob.arrayBuffer()`) and back (`new Blob([buf])`). IndexedDB can store an `ArrayBuffer` in any browser, which is why posters are stored that way.
- **IndexedDB** — the browser's built-in database. It lives inside the webview's own storage folder and survives restarts. It stores JavaScript objects (including byte buffers) under keys. This app uses the small `idb` library to talk to it. See chapter 04.
- **poster** — the thumbnail image for a media card. For a video it is one frame grabbed ~1 second in; for an image it is a shrunken copy. Saved as a JPEG blob, at most 340 px on its longest edge.
- **probe** — the act of loading a media file just enough to read its facts (duration, width, height) and draw the poster. Here it happens *in the webview* with an offscreen `<video>` or `<img>` — no ffmpeg, no Rust helper.
- **offscreen element** — a `<video>` or `<img>` that is created with `document.createElement(...)` but never attached to the page. It still loads and decodes; nobody sees it.
- **canvas 2D / `drawImage`** — the HTML `<canvas>` element is a bitmap you can draw on from JS. `ctx.drawImage(video, 0, 0, w, h)` copies the current video frame onto it, scaled to `w×h`. `canvas.toBlob(cb, "image/jpeg", 0.72)` encodes the bitmap as JPEG bytes.
- **average color sampling** — drawing the poster onto a **1×1 pixel canvas** and reading that one pixel. The browser averages all the pixels for you. The result (`rgb(r, g, b)`) is used for the flat rectangles when zoomed far out and for the minimap.
- **devicePixelRatio (DPR)** — how many physical screen pixels make one CSS pixel. On a 150% Windows display DPR = 1.5. Tauri reports a drop position in *physical* pixels; the code divides by DPR to get CSS pixels.
- **hydrate** — to fill in data that arrives later. A card is created as an empty "processing" placeholder, then *hydrated* with duration/size/poster when the probe finishes.
- **queue** — a waiting line. Tasks go in at the back; a fixed number run at once; the rest wait.
- **bounded concurrency** — "at most N at the same time". Here N = 2 for probing.
- **enqueue / pump** — `enqueue` puts a task in the line; `pump` starts as many waiting tasks as the limit allows, and is called again each time a task finishes.
- **store** — (zustand) one JavaScript object that holds app data; React components *subscribe* to a slice of it and re-render only when that slice changes. `useApp` is the UI store, `canvasStore` is the canvas store. See chapter 04.
- **hook** — a React function whose name starts with `use…`; it lets a component read store data or run side effects. `usePosterUrl(key)` is one.
- **selector** — the small function you pass to a store hook, e.g. `useApp((s) => s.hover)`, which picks out the one piece you care about.
- **LOD (level of detail)** — drawing less when things are small. When the canvas is zoomed out below 28 %, cards stop rendering images and become flat colored rectangles.
- **viewport / zoom** — the visible window onto the infinite canvas, and how magnified it is. React Flow keeps it as `transform = [x, y, zoom]`.
- **React Flow** — the library that draws the node canvas (chapter 05). A **node** is a card; a **handle** is the small dot you drag a connection from.
- **ephemeral** — "lives only for this session". In browser-demo mode (no Tauri), dropped files become blob URLs that die when the tab closes; such asset nodes get `ephemeral: true` and a "session" badge.
- **undo snapshot** — a saved copy of `{nodes, edges}` pushed onto the history stack *before* a user action, so Ctrl+Z can restore it (chapter 04).
- **debounce** — waiting a little before acting, and restarting the wait if the trigger fires again (used for autosave: 500 ms after the last change).
- **adapter** — an object that implements an agreed set of functions (an *interface*) so the rest of the app can swap the real thing behind it. `StorageAdapter` is the one here.
- **memo** — `React.memo(Component)` skips re-rendering a component when its props have not changed. All node components are wrapped in it. (**memoized** in general means "remembered so it is not computed twice" — the poster URL cache is memoization.)
- **Promise / async-await** — a Promise is a placeholder for a value that arrives later. `await` pauses *that function* until the value arrives, without freezing the page; other work keeps running in the meantime. Every probe step is a Promise.
- **codec** — the compression format of a video or image stream (H.264, VP9, HEVC/H.265, …). The file container (`.mp4`, `.mkv`) and the codec inside it are different things; WebView2 can open the container but still fail on the codec.
- **structured clone** — the browser's built-in deep-copy algorithm. IndexedDB stores values by structured-cloning them, which is why posters are stored as `ArrayBuffer` (always clonable) and not as something fancier.
- **CSS custom property / CSS variable** — a value named `--something` set on an element, which any rule underneath can read with `var(--something)`. The tile-size slider writes one.
- **pub/sub (publish/subscribe)** — writers "publish" a value into one place; readers "subscribe" and are told when it changes. A zustand store slot is exactly this.

---

## 3. The big picture

```text
                      THE OS / THE BROWSER
   ┌──────────────────────────────────────────────────────────────┐
   │  Explorer drag-drop (Tauri)       "Import" button (dialog)   │
   │  HTML5 drop (browser demo)         <input type=file> (demo)  │
   └──────────────┬──────────────────────────────┬────────────────┘
                  │ paths (or blob: URLs)         │
                  ▼                               ▼
        platform.listenForOsFileDrops      platform.pickMediaFiles
                  │ DroppedFile[] + client xy      │ DroppedFile[]
                  ▼                                ▼
        FlowCanvas (screenToFlowPosition)   DockBar → importViaPicker
                  └──────────────┬───────────────────┘
                                 ▼
                      controller.ingestFiles
                         │  filterMedia  (drop non-media, toast)
                         │  log "ingest.dropped"
                         ▼
            canvasStore.addAssetPlaceholders ──► gridPlace.gridPositions
                         │  (one undo snapshot, cards appear NOW,
                         │   status "processing", kind "video", dup flag)
                         ▼
                  controller.enqueueProbe
                         │  hydrateAsset({kind})  ← kindFromName
                         ▼
        ┌────────── IngestQueue(2) ─────────────┐     ┌──────────────────┐
        │  waiting: [task, task, task, ...]      │     │ StatusBar        │
        │  running: ≤ 2                          │     │ "processing N…"  │
        └──────────┬─────────────────────────────┘     │ (queuePending)   │
                   │ one task = one file                └──────────────────┘
                   ▼
            toMediaSrc(path)  → asset URL (Tauri) or blob: URL (demo)
                   ▼
            probe.probeAndPoster(src, kind)
              offscreen <video>/<img> ─► duration, w, h
              canvas.drawImage ─► 340px JPEG poster Blob + avgColor
                   ▼
            storage.setPoster("poster:<nodeId>", blob)   (IndexedDB)
            posterUrls.primePosterUrl(key, blob)          (object URL cache)
                   ▼
            canvasStore.hydrateAsset(nodeId, {status:"ready", posterKey, ...}, size)
                   ▼
            AssetNode re-renders → usePosterUrl(posterKey) → <img src=blob:…>
                   ▼
            autosave (500 ms) writes the canvas JSON  (chapter 04)

   Later, on screen:
     hover a ready VIDEO card  → appStore.hover = {nodeId} → that ONE card swaps
                                 its <img> for a muted <video src=asset URL>
     zoom below 28 %           → LodContext = true → every card is a flat rect
     double-click a card       → openMediaEditor → Library editor (chapter 11)
     Fullscreen button         → appStore.fullscreen → FullscreenOverlay
```

Walk through it from the top. Files enter at the top-left through exactly one of the `platform.ts` helpers, which normalize them into `DroppedFile` objects (`{ path, name, ephemeral }`). `controller.ingestFiles` is the single front door for canvas ingestion. It creates the cards *immediately* as placeholders, so the user sees a grid of spinners right away, and then hands the slow work (probing) to a queue that only lets two jobs run at once. Each finished job writes a poster into IndexedDB, registers a blob URL for it, and flips the card to "ready". From then on, the card just asks `usePosterUrl` for a URL and shows an `<img>`. Real `<video>` elements appear in only a few places, and only one at a time per "slot" (one hovered card, one fullscreen overlay).

**Analogy.** Think of a photo lab with a receptionist. Customers (files) come through one door (`ingestFiles`). The receptionist writes a ticket for each one and hangs an "in progress" tag on the wall right away (the placeholder card). Only two technicians work at a time (the queue); they take the next ticket from the pile, develop one thumbnail (the poster), file the negative in the archive (IndexedDB), pin a copy on the board (object URL cache), and flip the wall tag to "done" (hydrate). Customers walking past the wall never go into the darkroom themselves — they just look at the board.

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of a dropped video file (Tauri / Windows)

Let us drop `shot_01.mp4` and `notes.txt` onto the canvas.

1. **Tauri's native drop handler fires.** Because `dragDropEnabled: true` is set in [`tauri.conf.json:18`](../../src-tauri/tauri.conf.json#L18), the webview receives an event with *real file paths*. In [`platform.ts:81-93`](../../src/platform/platform.ts#L81) `getCurrentWebview().onDragDropEvent(...)` ignores everything except `type === "drop"`, reads `window.devicePixelRatio` ([`:84`](../../src/platform/platform.ts#L84)), and divides the physical drop position by it to get CSS pixels ([`:86`](../../src/platform/platform.ts#L86)). Each path becomes `{ path, name: baseName(path), ephemeral: false }` ([`:87-91`](../../src/platform/platform.ts#L87)). It calls the `onDrop` callback.

2. **FlowCanvas converts screen → canvas coordinates.** The callback was registered in [`FlowCanvas.tsx:424-430`](../../src/canvas/FlowCanvas.tsx#L424): it asks React Flow for `rf.screenToFlowPosition(client)` and calls `ingestFiles(files, flowPoint)`.

3. **`controller.ingestFiles` filters.** [`controller.ts:303-313`](../../src/state/controller.ts#L303). `filterMedia` ([`platform.ts:33-36`](../../src/platform/platform.ts#L33)) keeps only names whose extension `kindFromName` knows ([`format.ts:13-18`](../../src/utils/format.ts#L13)). `notes.txt` is dropped, and a toast says `1 non-media file ignored` ([`controller.ts:306`](../../src/state/controller.ts#L306)). Then it logs **`console.info("ingest.dropped", { count: 1 })`** ([`:309`](../../src/state/controller.ts#L309)).

4. **Placeholder cards appear instantly (synchronous, undoable).** `canvasStore.addAssetPlaceholders(kept, origin)` ([`canvasStore.ts:229-256`](../../src/state/canvasStore.ts#L229)) first takes **one undo snapshot** ([`:231`](../../src/state/canvasStore.ts#L231)), computes grid spots with `gridPositions` ([`:232`](../../src/state/canvasStore.ts#L232)), and builds one node per file with `status: "processing"`, `kind: "video"` (a guess, fixed in the next step — see the comment at [`:245`](../../src/state/canvasStore.ts#L245)), `origin: "uploaded"`, and `dup: true` if the same path is already on this canvas ([`:249`](../../src/state/canvasStore.ts#L249)). Node size is `170×236` ([`:252`](../../src/state/canvasStore.ts#L252)). It bumps `rev` so autosave will fire. `AssetNode` renders the spinner branch ([`AssetNode.tsx:57-62`](../../src/canvas/nodes/AssetNode.tsx#L57)).

5. **The counter goes up.** `app.bumpQueue(created.length)` ([`controller.ts:311`](../../src/state/controller.ts#L311)) adds to `queuePending` in the UI store ([`appStore.ts:184`](../../src/state/appStore.ts#L184)). `StatusBar` shows `processing 1…` ([`StatusBar.tsx:14`](../../src/canvas/StatusBar.tsx#L14)) and `EmptyHint` hides while anything is pending ([`EmptyHint.tsx:8`](../../src/canvas/EmptyHint.tsx#L8)).

6. **`enqueueProbe` fixes the kind and queues the job.** [`controller.ts:262-301`](../../src/state/controller.ts#L262). For each created node it calls `kindFromName` again ([`:264`](../../src/state/controller.ts#L264)) and immediately `hydrateAsset(nodeId, { kind })` ([`:266`](../../src/state/controller.ts#L266)) so an image placeholder is not labelled as a video. Then `queue.enqueue({ run })` ([`:267`](../../src/state/controller.ts#L267)) — the `run` closure (a closure is a function that remembers the variables around it — here `nodeId`, `file` and `kind`) is the whole per-file job.

7. **The queue starts it (or makes it wait).** `IngestQueue.enqueue` pushes to `waiting` and calls `pump()` ([`ingestQueue.ts:25-29`](../../src/media/ingestQueue.ts#L25)). `pump` starts tasks while `running < 2` ([`:32`](../../src/media/ingestQueue.ts#L32)). With one file, it starts at once. With 500 files, 498 wait.

8. **Inside the job: path → URL.** `toMediaSrc(file.path, file.ephemeral)` ([`controller.ts:271`](../../src/state/controller.ts#L271) → [`platform.ts:22-25`](../../src/platform/platform.ts#L22)) calls Tauri's `convertFileSrc`, producing an asset-protocol URL the webview can load.

9. **Probe (async, ~100 ms–2 s per file).** `probeAndPoster(src, "video")` → `probeVideo` ([`probe.ts:65-100`](../../src/media/probe.ts#L65)): creates an offscreen `<video>` (muted, `preload="auto"`, `crossOrigin="anonymous"`), sets `src`, waits for `loadedmetadata` (20 s timeout), reads `duration`, seeks to `min(1, duration*0.1)` seconds, waits for `seeked`, reads `videoWidth/videoHeight`, then `drawPoster` scales the frame to ≤340 px, samples the average color on a 1×1 canvas, and encodes a JPEG blob at quality 0.72. Finally it clears `src` and calls `video.load()` to free the decoder ([`:97-98`](../../src/media/probe.ts#L97)).

10. **Save the poster + register its URL.** `getStorage().setPoster("poster:<nodeId>", blob)` ([`controller.ts:273-274`](../../src/state/controller.ts#L273)) writes `{ buf: ArrayBuffer, type }` into the IndexedDB `posters` store ([`storage.ts:85-89`](../../src/storage/storage.ts#L85)). `primePosterUrl(posterKey, blob)` ([`controller.ts:275`](../../src/state/controller.ts#L275) → [`posterUrls.ts:41-45`](../../src/media/posterUrls.ts#L41)) creates one object URL and puts it in the session cache, so the card never has to read it back from disk.

11. **Hydrate the card (not undoable).** Landscape files get `272×189`, portrait `172×330` ([`controller.ts:276-277`](../../src/state/controller.ts#L276)). `hydrateAsset(nodeId, { status: "ready", durationSec, width, height, posterKey, avgColor }, size)` ([`:278-289`](../../src/state/controller.ts#L278)) patches the node's data and size and bumps `rev` ([`canvasStore.ts:258-270`](../../src/state/canvasStore.ts#L258)). No snapshot is taken — the store header explains that hydration "is background data arriving, not a user action" ([`canvasStore.ts:6-9`](../../src/state/canvasStore.ts#L6)). Log line: **`console.info("ingest.job", { path: "shot_01.mp4", ms: 412, ok: true })`** ([`controller.ts:290`](../../src/state/controller.ts#L290)).

12. **React re-renders the card.** `AssetNode` is subscribed through React Flow's node props. Now `d.status === "ready"`, so `usePosterUrl(d.posterKey)` ([`AssetNode.tsx:30`](../../src/canvas/nodes/AssetNode.tsx#L30)) finds the cached URL synchronously (it was primed in step 10) and the card renders `<img className="poster" src="blob:…">` ([`:91-92`](../../src/canvas/nodes/AssetNode.tsx#L91)) plus the `uploaded` flag, the duration badge (`formatDuration`), and the file name ([`:98-102`](../../src/canvas/nodes/AssetNode.tsx#L98)).

13. **Counter down, next task.** `finally { bumpQueue(-1) }` ([`controller.ts:296`](../../src/state/controller.ts#L296)); the queue's own `.finally` decrements `running` and calls `pump()` again ([`ingestQueue.ts:40-44`](../../src/media/ingestQueue.ts#L40)).

14. **Autosave.** The `canvasStore.subscribe` in [`controller.ts:66-68`](../../src/state/controller.ts#L66) saw `rev` change (twice: placeholder + hydrate) and scheduled `saveNow` 500 ms later; the console shows `canvas.saved`. The poster bytes were already saved in step 10; the canvas JSON only stores the *key* `poster:<nodeId>`.

**What is undoable here?** Only the *add* (step 4). Ctrl+Z removes the cards. The probe results are not separate undo steps; if you undo and redo, the node data in the snapshot is whatever it was at snapshot time.

### 4.2 Timeline for a 500-file drop

```text
t = 0 ms     ingest.dropped {count: 500}
             500 placeholder cards in a 8-column grid, all spinners
             StatusBar: "processing 500…"
t = 0 ms     queue: running 2, waiting 498
t ≈ 300 ms   ingest.job shot_001.mp4 ok   → card 1 ready, pump → running 2, waiting 497
t ≈ 350 ms   ingest.job shot_002.mp4 ok   → card 2 ready ...
...          (UI stays responsive: each job awaits browser events, never blocks)
t ≈ 500 ms   canvas.saved (first autosave after 500 ms of quiet... but every
             hydrate bumps rev, so in practice saves happen every ~500 ms
             while the queue is busy — scheduleSave resets the timer)
...
t ≈ 2–4 min  last ingest.job → queuePending 0 → "processing" badge disappears
```

### 4.3 Life of an *image* file

Same as above except step 9 uses `probeImage` ([`probe.ts:102-111`](../../src/media/probe.ts#L102)): `new Image()`, `crossOrigin="anonymous"`, set `src`, `await img.decode()` (20 s timeout), read `naturalWidth/Height`, then the same `drawPoster`. There is no `durationSec`. On the card, images never hover-play ([`AssetNode.tsx:38-41`](../../src/canvas/nodes/AssetNode.tsx#L38)); if a poster URL is missing the card falls back to showing the original file directly ([`:93-94`](../../src/canvas/nodes/AssetNode.tsx#L93)).

### 4.4 Life of a file that WebView2 cannot decode (e.g. some `.mkv`/HEVC)

(HEVC = H.265, a newer video codec that Windows often cannot decode without an extra codec pack; `.mkv` is just a container — see "codec" in section 2.)

1. Steps 1–8 as before; the card is a spinner.
2. In `probeVideo`, the offscreen `<video>` fires `error` instead of `loadedmetadata`, so the promise rejects with `"video failed to load (unsupported codec or unreadable file)"` ([`probe.ts:75`](../../src/media/probe.ts#L75)). If nothing fires at all, `withTimeout` rejects after 20 s with `"video metadata timed out after 20000ms"` ([`:19-33`](../../src/media/probe.ts#L19), [`:77-78`](../../src/media/probe.ts#L77)). A seek failure gives `"seek failed"` ([`:86`](../../src/media/probe.ts#L86)); a canvas failure gives `"poster encode failed"` ([`:57`](../../src/media/probe.ts#L57)).
3. The `catch` in [`controller.ts:291-294`](../../src/state/controller.ts#L291) hydrates `{ status: "error", error: message }` and logs `console.warn("ingest.job", { ..., ok: false, message })`.
4. `AssetNode` renders the red `asset-card broken` branch with a warning icon; the message is the tooltip ([`AssetNode.tsx:64-69`](../../src/canvas/nodes/AssetNode.tsx#L64), CSS [`styles.css:206-210`](../../src/styles.css#L206)). README line 188 says this honestly: "that's the decoder, not the file" ([`README.md:188`](../../README.md#L188)).
5. The queue does not care: `task.run()` handled its own error; `.catch(() => {})` in [`ingestQueue.ts:37-39`](../../src/media/ingestQueue.ts#L37) is only a safety net.

### 4.5 Life of an "Import" click

1. `DockBar` button → `importViaPicker(screenCenter(), rf.screenToFlowPosition)` ([`DockBar.tsx:76-85`](../../src/canvas/DockBar.tsx#L76)).
2. [`controller.ts:315-318`](../../src/state/controller.ts#L315) awaits `pickMediaFiles()`: on Tauri a native multi-select dialog with a "Media" filter ([`platform.ts:40-50`](../../src/platform/platform.ts#L40)); in the browser an invisible `<input type="file">` whose picks become blob URLs with `ephemeral: true` ([`:52-66`](../../src/platform/platform.ts#L52)).
3. Then `ingestFiles(files, screenToFlow(originClient))` — the rest is identical to 4.1, with the grid centered on the screen center.

### 4.6 Life of a reference upload from a generator (same pipeline, different door)

`enqueueProbe` is exported precisely so other features can reuse it ([`controller.ts:257-261`](../../src/state/controller.ts#L257)). `genFeature.addRefUploads` ([`genFeature.ts:473-532`](../../src/gen/genFeature.ts#L473)) and `setFrameUpload` ([`:535-568`](../../src/gen/genFeature.ts#L535)), and `imageGenFeature.addRefUploads` ([`imageGenFeature.ts:220-268`](../../src/gen/imageGenFeature.ts#L220)) each: pick files (`pickMediaFiles`), filter by kind with `kindFromName`, call `addAssetPlaceholders(files, {0,0}, explicitPositions)` (the positions come from `columnLayout`, so `origin` is ignored), wire the `ref` edges with `mutate(..., { snapshot: false })`, `bumpQueue(+n)`, then `enqueueProbe(created)`. Same queue, same probe, same poster keys. Chapters 09/10 own the layout part.

### 4.7 Life of a hover (video card)

1. Mouse enters a **ready, un-stacked video** asset card while the user is not panning/dragging → `onEnter` calls `app.setHover({ nodeId, x, y })` ([`AssetNode.tsx:39-43`](../../src/canvas/nodes/AssetNode.tsx#L39)). Images return early ([`:41`](../../src/canvas/nodes/AssetNode.tsx#L41)).
2. `appStore.hover` is a **single slot** ([`appStore.ts:51`](../../src/state/appStore.ts#L51), [`:156`](../../src/state/appStore.ts#L156)). Every card subscribes with the selector `s.hover?.nodeId === id` ([`AssetNode.tsx:32`](../../src/canvas/nodes/AssetNode.tsx#L32)) — a boolean, so only the card whose answer changed re-renders.
3. The hovered card swaps its `<img>` for `<video className="poster" src={toMediaSrc(d.path, d.ephemeral)} muted autoPlay loop playsInline>` ([`:89-90`](../../src/canvas/nodes/AssetNode.tsx#L89)). It plays the *real file* via the asset protocol, not the poster. CSS pins it to the card box ([`styles.css:187-189`](../../src/styles.css#L187)).
4. Mouse leaves → `setHover(null)` if it is still us ([`:44-47`](../../src/canvas/nodes/AssetNode.tsx#L44)) → the `<video>` unmounts → decoder released. Starting a pan or node drag calls `setInteracting(true)`, which *also* clears `hover` ([`appStore.ts:155`](../../src/state/appStore.ts#L155)); `FlowCanvas` wires that to `onMoveStart`/`onNodeDragStart`/`onSelectionDragStart` ([`FlowCanvas.tsx:528-542`](../../src/canvas/FlowCanvas.tsx#L528)). Switching tabs clears it too ([`appStore.ts:157`](../../src/state/appStore.ts#L157)).
5. `GenVideoNode` does the same dance, but its `<video>` source is the stored webm blob's object URL (`usePosterUrl(d.blobKey)`, [`GenVideoNode.tsx:23`](../../src/canvas/nodes/GenVideoNode.tsx#L23), [`:74-75`](../../src/canvas/nodes/GenVideoNode.tsx#L74)).

### 4.8 Life of a zoom-out

1. The user scrolls out. React Flow updates its internal `transform`.
2. Exactly one component, `LodProvider`, subscribes: `useStore((s) => s.transform[2] < LOD_THRESHOLD)` ([`LodContext.tsx:15`](../../src/canvas/LodContext.tsx#L15)), with `LOD_THRESHOLD = 0.28` ([`:10`](../../src/canvas/LodContext.tsx#L10)). It re-renders only when the boolean flips.
3. Every card reads the boolean with `useContext(LodContext)` ([`AssetNode.tsx:29`](../../src/canvas/nodes/AssetNode.tsx#L29), [`GenVideoNode.tsx:21`](../../src/canvas/nodes/GenVideoNode.tsx#L21), `GenImageNode.tsx:26`) and, when true, returns just `<div className="asset-lod" style={{ background: avgColor }} />` ([`AssetNode.tsx:34-36`](../../src/canvas/nodes/AssetNode.tsx#L34), CSS [`styles.css:212`](../../src/styles.css#L212)). No `<img>`, no `<video>`, no hover handlers.
4. `minimapColor` uses the same `avgColor` for the minimap ([`FlowCanvas.tsx:48-52`](../../src/canvas/FlowCanvas.tsx#L48)).

### 4.9 Life of a Fullscreen click

1. Some button calls `useApp.getState().setFullscreen({ kind, src, name })` — e.g. the small `fs-btn` on a generated video card ([`GenVideoNode.tsx:98-108`](../../src/canvas/nodes/GenVideoNode.tsx#L98)), generated image card (`GenImageNode.tsx:85-93`), or the Library editor ([`LibraryView.tsx:1231`](../../src/library/LibraryView.tsx#L1231)). (`GalleryDock`, `GalleryView` and `NodeEditor` also have such buttons, but those components are not mounted today — see 5.6.)
2. `FullscreenOverlay`, mounted once at the app root ([`BrollCanvasApp.tsx:91`](../../src/BrollCanvasApp.tsx#L91)), reads `useApp((s) => s.fullscreen)` ([`Fullscreen.tsx:12`](../../src/media/Fullscreen.tsx#L12)) and renders a fixed overlay with either an `<img>` (zoom/pan) or a `<video controls autoPlay loop>` ([`:74-101`](../../src/media/Fullscreen.tsx#L74)).
3. Esc (or Space for images) → `setFullscreen(null)` ([`:24-29`](../../src/media/Fullscreen.tsx#L24)); clicking the backdrop also closes ([`:68`](../../src/media/Fullscreen.tsx#L68)).

---

## 5. File by file

### 5.1 [`src/media/probe.ts`](../../src/media/probe.ts) — learn facts about a file and draw its poster, inside the webview

**Purpose.** Given a loadable URL and a kind, return `{ durationSec?, width, height, poster: Blob, avgColor }`. The header comment says why it works this way: "No ffmpeg, no sidecar — WebView2's own decoders do the work" ([`probe.ts:1-6`](../../src/media/probe.ts#L1)).

| Export | What it does | Who calls it |
| --- | --- | --- |
| `interface ProbeResult` ([`:9-15`](../../src/media/probe.ts#L9)) | the result shape | `controller.ts`, `libraryStore.ts` |
| `probeAndPoster(src, kind)` ([`:113-115`](../../src/media/probe.ts#L113)) | dispatches to `probeVideo` or `probeImage` | [`controller.ts:272`](../../src/state/controller.ts#L272), [`libraryStore.ts:154`](../../src/library/libraryStore.ts#L154) |

Internal pieces:

- `POSTER_MAX = 340` ([`:17`](../../src/media/probe.ts#L17)) — longest edge of the poster in pixels. Small on purpose: 2,000 posters × ~20 KB is tens of MB, fine for IndexedDB and for object URLs kept all session.
- `withTimeout(promise, ms, label)` ([`:19-33`](../../src/media/probe.ts#L19)) — races a promise against a timer. Without it, a file that never fires `loadedmetadata` would hold one of the two queue slots forever and the whole queue would stall at half speed (and, with two such files, stop). Every wait in this file is wrapped: metadata 20 s, seek 20 s, image decode 20 s.
- `drawPoster(source, w, h)` ([`:35-63`](../../src/media/probe.ts#L35)) — the shared drawing step:
  1. `scale = min(1, 340 / max(w, h))` ([`:36`](../../src/media/probe.ts#L36)) — never upscales.
  2. A `<canvas>` of `cw×ch` ([`:39-41`](../../src/media/probe.ts#L39)), `ctx.drawImage(source, 0, 0, cw, ch)` ([`:44`](../../src/media/probe.ts#L44)).
  3. **Average color**: draw *that* canvas onto a 1×1 canvas and `getImageData(0,0,1,1)` ([`:46-53`](../../src/media/probe.ts#L46)). Browser scaling does the averaging. Result string `rgb(r, g, b)`.
  4. `canvas.toBlob(cb, "image/jpeg", 0.72)` wrapped in a promise ([`:55-61`](../../src/media/probe.ts#L55)). Note it returns `{ poster: Promise<Blob>, avgColor: string }` — color is ready synchronously, the JPEG arrives later.
- `probeVideo(src)` ([`:65-100`](../../src/media/probe.ts#L65)) — see trace 4.1 step 9. Details worth noting: `crossOrigin = "anonymous"` ([`:69`](../../src/media/probe.ts#L69)) matters because of CORS (cross-origin resource sharing — the browser rule that decides whether a page may *read* data it loaded from another origin, i.e. another scheme/host/port). Drawing a cross-origin frame onto a canvas without CORS permission "taints" the canvas (marks it read-protected) and `toBlob`/`getImageData` would throw; the asset protocol and blob URLs are fine with it. The seek time is `min(1, duration*0.1)` ([`:82`](../../src/media/probe.ts#L82)) — 1 s in, or 10 % for very short clips. `videoWidth || 320` and `|| 180` are fallbacks so a weird file still gets a box ([`:92-93`](../../src/media/probe.ts#L92)). The `finally` block clears the `src` and calls `load()` ([`:96-99`](../../src/media/probe.ts#L96)) — this is how a decoder is released in Chromium; just dropping the element is not enough right away.
- `probeImage(src)` ([`:102-111`](../../src/media/probe.ts#L102)) — `img.decode()` returns a promise that resolves when the image is fully decoded (better than `onload`).

**Gotchas.**
- Everything here needs a real DOM (`document.createElement`). That is why no unit test covers `probe.ts`; `posterUrls.ts` even has a guard for "no `URL.createObjectURL`" in tests ([`posterUrls.ts:12-17`](../../src/media/posterUrls.ts#L12)).
- The Library reuses `probeAndPoster` too, but only for **videos**: its `queueProbes` loop ([`libraryStore.ts:121-172`](../../src/library/libraryStore.ts#L121)) first checks `item.mediaKind` ([`:125`](../../src/library/libraryStore.ts#L125)); images are measured with a plain `new Image()` + `onload` to get `naturalWidth/Height` (no poster is drawn — they display the file itself, [`:130-142`](../../src/library/libraryStore.ts#L130)), and only video items reach `probeAndPoster(src, "video")` ([`:154`](../../src/library/libraryStore.ts#L154)). So the hard-coded `"video"` there is correct, not a bug. (Chapter 11 owns the Library.)

### 5.2 [`src/media/ingestQueue.ts`](../../src/media/ingestQueue.ts) — a tiny bounded worker pool

**Purpose.** Run at most N async tasks at the same time; queue the rest. The header: "N probe jobs run at once (decoders are expensive), everything else waits its turn. Dropping 500 files enqueues 500 tasks; the UI stays responsive and cards hydrate as results land" ([`ingestQueue.ts:1-5`](../../src/media/ingestQueue.ts#L1)).

| Export | What it does | Who calls it |
| --- | --- | --- |
| `interface QueueTask { run: () => Promise<void> }` ([`:6-8`](../../src/media/ingestQueue.ts#L6)) | one unit of work | callers build these |
| `class IngestQueue` ([`:10-47`](../../src/media/ingestQueue.ts#L10)) | the pool | `new IngestQueue(2)` in [`controller.ts:252`](../../src/state/controller.ts#L252) and [`libraryStore.ts:93`](../../src/library/libraryStore.ts#L93) |

Fields and methods:

- `concurrency` ([`:11`](../../src/media/ingestQueue.ts#L11), default 2 in the constructor [`:17`](../../src/media/ingestQueue.ts#L17)).
- `running` ([`:12`](../../src/media/ingestQueue.ts#L12)) — how many tasks are in flight.
- `waiting: QueueTask[]` ([`:13`](../../src/media/ingestQueue.ts#L13)) — FIFO (first in, first out) array; `push` at the back, `shift` from the front.
- `onPending?: (pending) => void` ([`:15`](../../src/media/ingestQueue.ts#L15)) — optional callback whenever `waiting + running` changes. **Effectively unused today**: `controller.ts` sets it to an empty function with the comment "the counter is bumped explicitly below so it also covers 'waiting'" ([`controller.ts:253-255`](../../src/state/controller.ts#L253)), and `libraryStore.ts` never sets it. The UI counter is `appStore.queuePending`, bumped by hand.
- `get pending()` ([`:21-23`](../../src/media/ingestQueue.ts#L21)) — `running + waiting.length`.
- `enqueue(task)` ([`:25-29`](../../src/media/ingestQueue.ts#L25)) — push, notify, pump.
- `pump()` ([`:31-46`](../../src/media/ingestQueue.ts#L31)) — the heart:

```text
while (running < concurrency && waiting.length > 0):
    task = waiting.shift()
    running++
    task.run()
        .catch(ignore)          // task is expected to handle its own errors
        .finally(() => { running--; notify; pump() })   // ← re-enters the loop
```

The "enqueue/pump" pattern: `pump` is called from two places — when something is added, and when something finishes. It is idempotent (calling it extra times is harmless) because the `while` condition guards it.

```text
            enqueue(t1..t5)           t1 done               t2 done
 waiting:  [t1 t2 t3 t4 t5]   →   [t3 t4 t5]        →   [t4 t5]
 running:   0 → 2 (t1,t2)          1 → 2 (t2,t3)         1 → 2 (t3,t4)
```

**Why 2?** The comment says decoders are expensive ([`:2`](../../src/media/ingestQueue.ts#L2)); the controller header repeats "2 at a time" ([`controller.ts:8`](../../src/state/controller.ts#L8)); CODE_TOUR says "so 500 drops don't stampede the decoder" ([`CODE_TOUR.md:75`](../../docs/CODE_TOUR.md#L75)) and README 49 says "hydrated by a background queue (2 at a time)" ([`README.md:49`](../../README.md#L49)). My reading: each probe holds a hardware/software video decoder plus a canvas; two keeps the CPU/GPU busy without starving the UI thread or running out of decoder instances (WebView2 limits how many media elements can decode at once).

**Compare with [`src/gen/jobQueue.ts`](../../src/gen/jobQueue.ts)** (chapter 09). Same idea — a `pump()` loop guarded by `running < max` ([`jobQueue.ts:43-52`](../../src/gen/jobQueue.ts#L43)) — but with three **priority lanes** `high → normal → low` ([`:34-35`](../../src/gen/jobQueue.ts#L34)), FIFO within a lane, a configurable `concurrency` read at pump time ([`:44`](../../src/gen/jobQueue.ts#L44)), and each job narrated in the terminal with wait/run timings ([`:63`](../../src/gen/jobQueue.ts#L63), [`:69`](../../src/gen/jobQueue.ts#L69)). Its header says so explicitly: "at most `concurrency` requests hit the API at once (like ingestQueue)" ([`:4`](../../src/gen/jobQueue.ts#L4)). `IngestQueue` is the simple class version; `jobQueue` is the module-singleton version with lanes. Also note `submitJob` returns the producer's result and **re-throws** errors ([`:77-79`](../../src/gen/jobQueue.ts#L77)), while `IngestQueue` swallows them (its tasks return `void`).

**Gotchas.** There is no cancel, no pause, no priority. If you undo a drop, the queued probes still run for nodes that no longer exist; `hydrateAsset` on a missing id changes no node (`nodes.map` finds nothing) — though it still bumps `rev` ([`canvasStore.ts:260`](../../src/state/canvasStore.ts#L260)), so one extra autosave fires — and the poster is still written to IndexedDB under `poster:<deadId>` — a small leak. I found no code that deletes posters for deleted canvas asset nodes (only `promptsStore` calls `deletePoster`, see [`promptsStore.ts:154`](../../src/prompts/promptsStore.ts#L154), [`:193`](../../src/prompts/promptsStore.ts#L193), [`:249`](../../src/prompts/promptsStore.ts#L249)).

### 5.3 [`src/media/posterUrls.ts`](../../src/media/posterUrls.ts) — poster key → object URL cache

**Purpose.** "Poster blobs live in storage; the DOM wants object URLs. This module keeps a session cache of key → objectURL so 2,000 cards never re-read storage. URLs are kept for the app's lifetime (a few MB — cheap and simple)" ([`posterUrls.ts:1-5`](../../src/media/posterUrls.ts#L1)). In other words: it is the memoized bridge between "bytes in the database" and "a `src` attribute".

| Export | What it does | Who calls it |
| --- | --- | --- |
| `getPosterUrl(key)` ([`:19-33`](../../src/media/posterUrls.ts#L19)) | async: cache hit → URL; else read blob from storage, make URL, cache it. De-duplicates concurrent reads with an `inflight` map. Returns `null` if the key is missing. | `usePosterUrl`; warm-ups in [`libraryStore.ts:234`](../../src/library/libraryStore.ts#L234) and [`promptsStore.ts:124`](../../src/prompts/promptsStore.ts#L124) |
| `peekPosterUrl(key)` ([`:36-38`](../../src/media/posterUrls.ts#L36)) | sync cache peek; `null` until primed/fetched | [`displayable.ts:50`](../../src/preview/displayable.ts#L50), [`libraryFs.ts:227`](../../src/library/libraryFs.ts#L227), [`galleryMedia.ts:10,14`](../../src/gallery/galleryMedia.ts#L10) |
| `primePosterUrl(key, blob, replace=false)` ([`:41-45`](../../src/media/posterUrls.ts#L41)) | register a URL for a blob you already hold (no storage round-trip). Skips if cached unless `replace`. | [`controller.ts:275`](../../src/state/controller.ts#L275), [`genFeature.ts:232,303-304`](../../src/gen/genFeature.ts#L232), [`imageGenFeature.ts:138`](../../src/gen/imageGenFeature.ts#L138), [`libraryStore.ts:157,488,494`](../../src/library/libraryStore.ts#L157), [`promptsStore.ts:239`](../../src/prompts/promptsStore.ts#L239), [`openMediaEditor.ts:69,72`](../../src/canvas/openMediaEditor.ts#L69) |
| `usePosterUrl(key)` ([`:48-66`](../../src/media/posterUrls.ts#L48)) | React hook: returns the URL (sync from cache if possible, else after an async fetch). Guards against a stale result with an `alive` flag. | every card and tile — see table below |

Internals: two module-level maps, `urls` (key → URL) and `inflight` (key → pending promise) ([`:9-10`](../../src/media/posterUrls.ts#L9)). `makeObjectUrl` ([`:13-17`](../../src/media/posterUrls.ts#L13)) returns `null` when `URL.createObjectURL` does not exist (Node test environment).

**Why never revoke?** Because the same key is asked for again and again: a card's `<img>` is re-created every time the card flips out of LOD, comes out of a pile, or the canvas is closed and reopened, and the Library/Docs/Prompts tiles re-mount every time you switch tabs — and each `<img>` needs a stable `src`. Revoking on unmount would force a re-read from IndexedDB plus a new URL every time. Keeping one URL per key for the session is the trade: a few MB of memory for zero re-reads. (Stated in the header; my reading of the consequence.) Note: React Flow does **not** unmount off-screen cards here while you pan — `onlyRenderVisibleElements` is not set (see 5.15) — so panning alone does not re-mount anything.

**The same store serves many things.** `StorageAdapter.getPoster/setPoster` is a generic **blob store keyed by string** — the name "poster" is historical. Every prefix I found by grepping `setPoster(` and the key templates:

| Key prefix | What the bytes are | Who writes it | Who reads it |
| --- | --- | --- | --- |
| `poster:<assetNodeId>` | JPEG poster of a dropped/imported file | [`controller.ts:273-274`](../../src/state/controller.ts#L273) | `AssetNode` via `usePosterUrl(d.posterKey)` |
| `genimg:<genImageNodeId>` | the generated image itself (full bytes) | [`genFeature.ts:230-232`](../../src/gen/genFeature.ts#L230), [`imageGenFeature.ts:136-138`](../../src/gen/imageGenFeature.ts#L136) | `GenImageNode.tsx:27`, `displayable.ts`, `LeftPanel.tsx:69`, `FrameGallery.tsx:37` |
| `genvid:<genVideoNodeId>` | the generated webm clip (full bytes) | [`genFeature.ts:299-301`](../../src/gen/genFeature.ts#L299) | `GenVideoNode` hover `<video>` ([`:23`](../../src/canvas/nodes/GenVideoNode.tsx#L23)), `displayable.ts`, `canvasBridge.ts:28` |
| `poster:genvid:<genVideoNodeId>` | JPEG poster of that clip (`poster:${blobKey}`) | [`genFeature.ts:300-302`](../../src/gen/genFeature.ts#L300) | `GenVideoNode` `usePosterUrl(d.posterKey)` ([`:22`](../../src/canvas/nodes/GenVideoNode.tsx#L22)) |
| `libposter:<libraryItemId>` | JPEG poster of a library item | [`libraryStore.ts:155-156`](../../src/library/libraryStore.ts#L155), [`:492-493`](../../src/library/libraryStore.ts#L492) | `LibraryView.tsx:323`, `DocsView.tsx:574` |
| `libmedia:<libraryItemId>` | full media bytes of a canvas-born library item (sent-to-library clips, screenshots) | [`libraryStore.ts:486-487`](../../src/library/libraryStore.ts#L486), [`LibraryView.tsx:650`](../../src/library/LibraryView.tsx#L650) | `libraryFs.itemSrc` ([`:224-228`](../../src/library/libraryFs.ts#L224)), `exporter.ts:158` |
| `promptimg:<pimgId>` | reference images attached to a prompt | [`promptsStore.ts:237-238`](../../src/prompts/promptsStore.ts#L237) | `PromptsView.tsx:34,178`, `PromptPicker.tsx:18`; deleted via `deletePoster` |

Other tabs also create asset nodes **already ready** with `blobKey`/`posterKey` pointing at these keys (library drop → [`ToolsRail.tsx:57-69`](../../src/canvas/ToolsRail.tsx#L57), prompt image → [`canvasOut.ts:23-32`](../../src/prompts/canvasOut.ts#L23), docs builder → [`canvasBuilder.ts:205-214`](../../src/docs/canvasBuilder.ts#L205); `GalleryDock.tsx:77` does too but that component is not mounted today). Those skip the probe queue entirely; `AssetNode` handles them with the `d.posterKey ?? d.blobKey` fallback ([`AssetNode.tsx:30`](../../src/canvas/nodes/AssetNode.tsx#L30)). Chapter 07 lists every door.

**Gotchas.**
- `peekPosterUrl` returns `null` for anything not yet loaded this session. `displayable.ts` relies on it for asset nodes that carry a `blobKey` ([`displayable.ts:50`](../../src/preview/displayable.ts#L50)) — if nothing primed/fetched that key yet, `src` is `null` and the consumer shows nothing until someone calls `getPosterUrl`. `libraryStore.init` warms `mediaBlobKey`s for this reason ([`libraryStore.ts:233-235`](../../src/library/libraryStore.ts#L233)).
- The `replace` flag exists because `ingestExternal` may re-store bytes for an existing id ([`libraryStore.ts:488`](../../src/library/libraryStore.ts#L488)); without it the old URL (old bytes) would stick.

### 5.4 [`src/media/gridPlace.ts`](../../src/media/gridPlace.ts) — where N dropped files land

**Purpose.** "Where do 500 dropped files go? In a tidy grid around the drop point instead of one giant pile. Cells are sized for the larger card preset so hydrated landscape/portrait cards never overlap" ([`gridPlace.ts:1-5`](../../src/media/gridPlace.ts#L1)).

| Export | Value / behavior | Who calls it |
| --- | --- | --- |
| `GRID_COLS = 8` ([`:8`](../../src/media/gridPlace.ts#L8)) | max columns | tests |
| `CELL_W = 296`, `CELL_H = 344` ([`:9-10`](../../src/media/gridPlace.ts#L9)) | cell size in canvas units; bigger than the largest hydrated card (272×189 landscape, 172×330 portrait) so cards never touch | tests |
| `gridPositions(count, origin)` ([`:12-25`](../../src/media/gridPlace.ts#L12)) | `cols = min(8, max(1, count))`, `rows = ceil(count/cols)`; the whole grid is **centered** on `origin` (`left = origin.x - (cols-1)*CELL_W/2`, same for top); item *i* goes to column `i % cols`, row `floor(i / cols)` | [`canvasStore.ts:232`](../../src/state/canvasStore.ts#L232) (only when the caller passes no explicit positions) |

```text
count = 11, origin = (0,0)  →  cols 8, rows 2
   (-1036,-172) (-740,-172) ... (+1036,-172)      ← row 0: 8 cards
   (-1036,+172) (-740,+172) (-444,+172)           ← row 1: 3 cards
```

Tested in [`tests/gridPlace.test.ts`](../../tests/gridPlace.test.ts): one item lands exactly on the drop point ([`:5-8`](../../tests/gridPlace.test.ts#L5)); 30 items are unique and neighbors are exactly one cell apart ([`:10-17`](../../tests/gridPlace.test.ts#L10)); the 9th item wraps to a new row ([`:19-22`](../../tests/gridPlace.test.ts#L19)).

**Gotcha.** The grid is built "kind-blind" — it does not know yet which files are portrait; that is why cells are sized for the worst case (header comment). Positions are plain canvas coordinates; no collision check with existing nodes is done.

### 5.5 [`src/media/SizeCtl.tsx`](../../src/media/SizeCtl.tsx) — the shared tile-size slider

**Purpose.** One slider that every media grid (Library, Gallery, Gallery dock) shares. "Width in px drives a CSS variable; tiles keep their own aspect-ratio, so nothing distorts" ([`SizeCtl.tsx:1-2`](../../src/media/SizeCtl.tsx#L1)).

| Export | What it does | Who calls it |
| --- | --- | --- |
| `useTileSize(surface, def)` ([`:5-15`](../../src/media/SizeCtl.tsx#L5)) | a `useState` whose initial value comes from `localStorage["bcv:tiles:<surface>"]` (or `def`), and whose setter also writes back. Returns `[width, setWidth]`. | [`LibraryView.tsx:712`](../../src/library/LibraryView.tsx#L712) (`"library"`, 150), [`GalleryView.tsx:30`](../../src/gallery/GalleryView.tsx#L30) (`"gallery"`, 180), [`GalleryDock.tsx:102`](../../src/canvas/GalleryDock.tsx#L102) (`"gallerydock"`, 108) |
| `SizeCtl({ value, onChange })` ([`:17-23`](../../src/media/SizeCtl.tsx#L17)) | `<label class="size-ctl"><input type="range" min=72 max=320 step=4>` | same three places |

The consumers put the number into a CSS custom property, e.g. `style={{ "--tile-w": `${tileW}px` }}` ([`GalleryView.tsx:102`](../../src/gallery/GalleryView.tsx#L102), [`GalleryDock.tsx:160`](../../src/canvas/GalleryDock.tsx#L160)), and the grids use `column-width: var(--tile-w, …)` ([`styles.css:1916`](../../src/styles.css#L1916), [`:1964`](../../src/styles.css#L1964)). The Library does its own "justified masonry" math from `tileW` instead ([`LibraryView.tsx:748-755`](../../src/library/LibraryView.tsx#L748)). Slider CSS: [`styles.css:1950`](../../src/styles.css#L1950).

**Gotchas.**
- `localStorage` is per-origin and per-webview profile, not part of the `StorageAdapter`; this preference will not travel with a ClipPilot adapter.
- Of the three consumers, only the Library one is live today: I grepped `src/` and found **no place that mounts `<GalleryView>` or `<GalleryDock>`** (no JSX use, no import of those modules — only `appStore.galleryDockOpen`/`setGalleryDockOpen` still exist). So in practice `bcv:tiles:library` is the only key that gets written. Chapters 06/13 cover those two files.

### 5.6 [`src/media/Fullscreen.tsx`](../../src/media/Fullscreen.tsx) — the one fullscreen viewer

**Purpose.** "Fullscreen viewer for images and videos. Images: wheel zooms (toward the cursor, 1–6×), drag pans while zoomed, double-click resets. Exit with Esc, Space, or a click anywhere off the media" ([`Fullscreen.tsx:1-5`](../../src/media/Fullscreen.tsx#L1)). Note: "toward the cursor" is in the comment, but the code zooms about the element's center (`transform: translate(...) scale(...)` with pan unchanged on wheel, [`:79-84`](../../src/media/Fullscreen.tsx#L79)) — I could not find cursor-anchored math; treat that comment phrase as aspirational.

| Export | What it does | Who mounts it |
| --- | --- | --- |
| `FullscreenOverlay()` ([`:11-105`](../../src/media/Fullscreen.tsx#L11)) | renders `null` unless `appStore.fullscreen` is set; otherwise a fixed `fs-overlay` | once, [`BrollCanvasApp.tsx:91`](../../src/BrollCanvasApp.tsx#L91) |

How it works:
- State it reads: `useApp((s) => s.fullscreen)` — shape `{ kind, src, name?, libraryItemId? }` ([`appStore.ts:67`](../../src/state/appStore.ts#L67)). Setters (grep `setFullscreen(`): `GenVideoNode.tsx:104`, `GenImageNode.tsx:91`, `LibraryView.tsx:1107,1231` — those three components are mounted and live; `GalleryDock.tsx:200`, `GalleryView.tsx:127,158,195` and `NodeEditor.tsx:181` also call it, but **those three components are not mounted anywhere today** (grep finds no JSX use and no import of those modules), so only the canvas cards and the Library can actually open the viewer.
- Local state: `zoom`, `pan`, a `drag` ref ([`:14-16`](../../src/media/Fullscreen.tsx#L14)); reset whenever `fs` changes ([`:19-20`](../../src/media/Fullscreen.tsx#L19)).
- A **capture-phase** `keydown` listener on `window` ([`:60-61`](../../src/media/Fullscreen.tsx#L60)) — the third argument `true` to `addEventListener` means "run on the way *down* to the target, before normal listeners" — so it wins over the global shortcuts (chapter 15): Esc always closes; Space closes for images ([`:24-29`](../../src/media/Fullscreen.tsx#L24)); for videos the Library editor's transport keys work here too via `matchesKey` ([`keymap.ts:292`](../../src/shortcuts/keymap.ts#L292)): `editor.restart`, `editor.playPause`, `editor.screenshot` (lazy-imports `takeScreenshot` from `LibraryView` when a `libraryItemId` is present, [`:41-48`](../../src/media/Fullscreen.tsx#L41)), `editor.seekBack5s/Fwd5s`, `editor.seekBackFrames/FwdFrames` (3/30 s steps) ([`:32-58`](../../src/media/Fullscreen.tsx#L32); key defaults at [`keymap.ts:236-242`](../../src/shortcuts/keymap.ts#L236)).
- Clicking the backdrop itself (not the media) closes ([`:68`](../../src/media/Fullscreen.tsx#L68)). Images: wheel → zoom ×1.15 per notch, clamped 1–6 ([`:80-84`](../../src/media/Fullscreen.tsx#L80)); pointer drag pans when zoomed, using pointer capture (`setPointerCapture` — the element keeps getting the pointer's move/up events even if the pointer slides off it) ([`:89-98`](../../src/media/Fullscreen.tsx#L89)). Videos: plain `<video controls autoPlay loop>` ([`:101`](../../src/media/Fullscreen.tsx#L101)).
- CSS: [`styles.css:1931-1941`](../../src/styles.css#L1931).

**Gotcha.** `autoPlay` without `muted` — WebView2 in a Tauri app generally allows it (the user just clicked), but in a plain browser tab autoplay-with-sound can be blocked; you would then see the controls but no playback until you press play.

### 5.7 [`src/platform/platform.ts`](../../src/platform/platform.ts) — the OS boundary for media (the four helpers)

**Purpose.** Turn OS/browser file events into `DroppedFile[]`, and paths into loadable URLs. The header's claim "The ONLY file that talks to Tauri" ([`platform.ts:1-2`](../../src/platform/platform.ts#L1)) is **out of date**: 8 other files import `@tauri-apps/*` today (`docsStore.ts`, `galleryMedia.ts`, `galleryStore.ts`, `canvasBridge.ts`, `exporter.ts`, `libraryFs.ts`, `RightPanel.tsx`, `promptsStore.ts`) — 9 files in total counting this one (I grepped `src/` for `@tauri-apps`). It is still the *only* one used by the canvas ingestion path.

| Export | What it does | Who calls it |
| --- | --- | --- |
| `isTauri` ([`:18-19`](../../src/platform/platform.ts#L18)) | `"__TAURI_INTERNALS__" in window` | many |
| `toMediaSrc(path, ephemeral?)` ([`:22-25`](../../src/platform/platform.ts#L22)) | blob URL or not-Tauri → return `path` unchanged; else `convertFileSrc(path)` (asset protocol URL) | [`controller.ts:271`](../../src/state/controller.ts#L271), [`AssetNode.tsx:90,94`](../../src/canvas/nodes/AssetNode.tsx#L90), [`displayable.ts:50`](../../src/preview/displayable.ts#L50), [`canvasBridge.ts:70`](../../src/library/canvasBridge.ts#L70), [`libraryFs.ts:233,235`](../../src/library/libraryFs.ts#L233) |
| `filterMedia(files)` ([`:33-36`](../../src/platform/platform.ts#L33)) | keep files whose `kindFromName` is not null; count ignored | [`controller.ts:305`](../../src/state/controller.ts#L305) |
| `pickMediaFiles()` ([`:39-67`](../../src/platform/platform.ts#L39)) | Tauri: `openDialog({ multiple, filters: [Media: mp4 mov webm m4v mkv jpg jpeg png webp gif bmp] })`; browser: hidden `<input type=file>` → blob URLs, `ephemeral: true` | [`controller.ts:316`](../../src/state/controller.ts#L316), [`genFeature.ts:477,538`](../../src/gen/genFeature.ts#L477), [`imageGenFeature.ts:223`](../../src/gen/imageGenFeature.ts#L223) |
| `interface DropHandler` ([`:69-71`](../../src/platform/platform.ts#L69)) | `(files, client{x,y}) => void` | — |
| `listenForOsFileDrops(onDrop)` ([`:77-121`](../../src/platform/platform.ts#L77)) | Tauri: `onDragDropEvent`, DPR-corrected position; browser: `dragover`/`drop` on `window` → blob URLs. Returns an unsubscribe. The `disposed` flag ([`:80,95-96`](../../src/platform/platform.ts#L80)) handles the case where the component unmounts before the async `.then(un)` arrives. | [`FlowCanvas.tsx:425`](../../src/canvas/FlowCanvas.tsx#L425) |

**Path vs URL, concretely.**
- Tauri mode: `path = "C:\\clips\\a.mp4"` → `toMediaSrc` → `"http://asset.localhost/C%3A%5Cclips%5Ca.mp4"` (the exact text depends on Tauri; it is whatever `convertFileSrc` returns). This works because `assetProtocol.enable = true` with `scope: ["**"]` in [`tauri.conf.json:23-26`](../../src-tauri/tauri.conf.json#L23) — any file on disk may be read. The Rust side adds nothing ([`main.rs:1-3`](../../src-tauri/src/main.rs#L1)).
- Browser mode: `path` is *already* `"blob:http://localhost:5173/…"` made by `URL.createObjectURL(file)` in [`platform.ts:59`](../../src/platform/platform.ts#L59) / [`:109`](../../src/platform/platform.ts#L109). `ephemeral: true`. When the tab closes the blob dies, so the saved canvas JSON will point at a dead URL next time; the card shows the poster (which *was* saved to IndexedDB) but hover-play and fullscreen will fail. The `session` badge warns the user ([`AssetNode.tsx:99`](../../src/canvas/nodes/AssetNode.tsx#L99), CSS [`styles.css:514`](../../src/styles.css#L514)).

**The WebView2 drag note** ([`platform.ts:6-10`](../../src/platform/platform.ts#L6), repeated in [`dockDrag.ts:1-8`](../../src/canvas/dockDrag.ts#L1) and [`README.md:187`](../../README.md#L187)): Tauri's native drop handler is what gives us real paths, but on Windows it swallows HTML5 drag events inside the webview. So *nothing else in the app may use HTML5 drag-and-drop* — the dock uses pointer events. This is why `listenForOsFileDrops` has two completely different implementations.

### 5.8 [`src/utils/format.ts`](../../src/utils/format.ts) — two tiny pure helpers

| Export | What it does | Who calls it |
| --- | --- | --- |
| `formatDuration(sec)` ([`:2-8`](../../src/utils/format.ts#L2)) | `7.3 → "0:07"`, `84 → "1:24"`, `undefined`/`Infinity` → `""` (rounds to nearest second) | [`AssetNode.tsx:101`](../../src/canvas/nodes/AssetNode.tsx#L101), `HoverPreview`, `PlayerModal`, `RightPanel`, `LibraryView` |
| `kindFromName(name)` ([`:13-18`](../../src/utils/format.ts#L13)) | lower-cased extension → `"video"` (`mp4 mov webm m4v mkv`, [`:11`](../../src/utils/format.ts#L11)) / `"image"` (`jpg jpeg png webp gif bmp`, [`:12`](../../src/utils/format.ts#L12)) / `null` | `platform.filterMedia`, [`controller.ts:264`](../../src/state/controller.ts#L264), `genFeature`, `imageGenFeature` |

Tested in [`tests/format.test.ts`](../../tests/format.test.ts): durations ([`:4-10`](../../tests/format.test.ts#L4)), `"clip.MP4"` → video (case-insensitive), `"frame.webp"` → image, `"notes.txt"` → null ([`:12-18`](../../tests/format.test.ts#L12)).

**Gotcha.** The kind is decided by *file name only*. A `.mkv` that WebView2 cannot decode is still "video" and goes through the full probe, failing with the codec error. The lists here and the dialog filter in `pickMediaFiles` must be kept in sync by hand (they are today).

### 5.9 [`src/state/controller.ts`](../../src/state/controller.ts) — the ingestion section (lines 250–318)

Chapter 04 covers the rest of this file. The ingestion section owns three exports and one module-level queue:

| Export | What it does | Who calls it |
| --- | --- | --- |
| `const queue = new IngestQueue(2)` ([`:252`](../../src/state/controller.ts#L252)) | the canvas's one probe queue (a *module singleton*: one instance created when the file first loads, shared by everyone who imports the module) | internal |
| `enqueueProbe(created)` ([`:262-301`](../../src/state/controller.ts#L262)) | fix `kind`, queue one probe job per node; each job: `toMediaSrc` → `probeAndPoster` → `setPoster` + `primePosterUrl` → `hydrateAsset(ready|error)` → `bumpQueue(-1)` | `ingestFiles`, `genFeature.ts:531,567`, `imageGenFeature.ts:267` |
| `ingestFiles(files, origin)` ([`:303-313`](../../src/state/controller.ts#L303)) | filter + toast → `ingest.dropped` log → placeholders → `bumpQueue(+n)` → `enqueueProbe` | [`FlowCanvas.tsx:428`](../../src/canvas/FlowCanvas.tsx#L428), `importViaPicker` |
| `importViaPicker(originClient, screenToFlow)` ([`:315-318`](../../src/state/controller.ts#L315)) | `pickMediaFiles` then `ingestFiles` | [`DockBar.tsx:81`](../../src/canvas/DockBar.tsx#L81) |

The header comment documents the exact chain ([`:5-10`](../../src/state/controller.ts#L5)) and matches the code today. The contract for `enqueueProbe` is in its comment: "Callers bumpQueue(+n) beforehand; each job bumps -1 as it finishes" ([`:260`](../../src/state/controller.ts#L260)). If you forget the `+n`, `queuePending` is clamped at 0 by `bumpQueue` ([`appStore.ts:184`](../../src/state/appStore.ts#L184)) so it cannot go negative — but the badge will not show. Note that the **same counter is also bumped by generation batches** — `genFeature.ts:174` (+n per Run) / `:246`, `:316` (−1 per finished card) and `imageGenFeature.ts:132` / `:147` — so the StatusBar's "processing N…" counts probes *and* running generations together (that is why `flowEngine.test.ts` checks `queuePending` returns to 0, see 5.17).

**Why the receptionist?** "Components never talk to storage directly — they call these functions" ([`:2-3`](../../src/state/controller.ts#L2)). MERGE_CONTRACT says the same: only the controller (and a few feature modules) touch `getStorage()` ([`MERGE_CONTRACT.md:27`](../../docs/MERGE_CONTRACT.md#L27)). That claim is also a bit stale — `genFeature`, `libraryStore`, `promptsStore`, `RightPanel`, `canvasBridge`, `openMediaEditor`, `exporter` all call `getStorage().getPoster/setPoster` now — but they all go through the same adapter interface, so the *swap point* still holds.

### 5.10 [`src/preview/displayable.ts`](../../src/preview/displayable.ts) — one shape for "something I can play"

**Purpose.** Three node kinds carry media in three different ways (asset: a path; genImage: a blob key; genVideo: blob key + poster key). This module flattens them into `Displayable { kind, src, name, durationSec?, width?, height?, path? }` ([`displayable.ts:12-21`](../../src/preview/displayable.ts#L12)) so viewers stay simple.

| Export | What it does | Who calls it |
| --- | --- | --- |
| `useDisplayable(node)` ([`:23-59`](../../src/preview/displayable.ts#L23)) | hook: calls `usePosterUrl` for a genImage's `blobKey` and a genVideo's `blobKey` (both hooks always run, to keep hook order stable — [`:26-27`](../../src/preview/displayable.ts#L26)); returns `null` unless the node is ready. Assets: `src = blobKey ? peekPosterUrl(blobKey) : toMediaSrc(path, ephemeral)` ([`:50`](../../src/preview/displayable.ts#L50)); `path` only for non-ephemeral assets (enables "Copy path") ([`:55`](../../src/preview/displayable.ts#L55)) | [`NodeEditor.tsx:26`](../../src/canvas/NodeEditor.tsx#L26), [`RightPanel.tsx:184`](../../src/panels/RightPanel.tsx#L184), `HoverPreview`, `PlayerModal` — **none of these four components is mounted today** (grep; see 5.11/5.12 and 7.2), so this hook currently has no live caller |
| `isDisplayable(node)` ([`:62-67`](../../src/preview/displayable.ts#L62)) | asset/genImage/genVideo with `status === "ready"` | [`FlowCanvas.tsx:350`](../../src/canvas/FlowCanvas.tsx#L350) (gate for double-click — the one live caller), [`RightPanel.tsx:234`](../../src/panels/RightPanel.tsx#L234), `PlayerModal` |
| `spatialOrder(nodes)` ([`:70-76`](../../src/preview/displayable.ts#L70)) | ready nodes sorted by 80-px row bands then x | **this export looks unused — I found no callers.** `PlayerModal.tsx` defines its own identical local copy ([`PlayerModal.tsx:16-22`](../../src/preview/PlayerModal.tsx#L16)) instead of importing this one. |

**Gotcha.** For a genVideo, `src` is the *clip* URL (from `blobKey`), not the poster — the panel wants to play it. The poster key is not part of `Displayable`.

### 5.11 [`src/preview/HoverPreview.tsx`](../../src/preview/HoverPreview.tsx) — the floating hover card (NOT MOUNTED TODAY)

**Purpose (as written).** "The ONE hover preview in the whole app. Asset cards only report 'the mouse is on me'; this component waits 300ms, then shows a floating card near the cursor playing the real file muted (videos) or the full image" ([`HoverPreview.tsx:1-7`](../../src/preview/HoverPreview.tsx#L1)).

| Export | What it does | Who mounts it |
| --- | --- | --- |
| `HoverPreview()` ([`:18-54`](../../src/preview/HoverPreview.tsx#L18)) | debounced floating `<video>`/`<img>` | **nobody** — grep finds no import of `HoverPreview` anywhere in `src/`. `BrollCanvasApp.tsx` does not render it. |

What it would do: read `hover` and `interacting` ([`:19-20`](../../src/preview/HoverPreview.tsx#L19)); a 300 ms `setTimeout` debounce ([`:24-31`](../../src/preview/HoverPreview.tsx#L24)); find the node ([`:33`](../../src/preview/HoverPreview.tsx#L33)); `useDisplayable` ([`:34`](../../src/preview/HoverPreview.tsx#L34)); clamp the card inside the window ([`:38-39`](../../src/preview/HoverPreview.tsx#L38)); render a `hover-preview` div with a muted looping `<video>` ([`:44`](../../src/preview/HoverPreview.tsx#L44)) or `<img>` ([`:46`](../../src/preview/HoverPreview.tsx#L46)).

**What replaced it.** The hover behavior moved *into the cards*: `AssetNode` ([`:89-90`](../../src/canvas/nodes/AssetNode.tsx#L89)) and `GenVideoNode` ([`:74-75`](../../src/canvas/nodes/GenVideoNode.tsx#L74)) mount a `<video>` inline while hovered. `AssetNode`'s header now says exactly that: "a card only mounts a `<video>` while it is THE hovered card (muted, inline — this is the video hover preview). Images never preview on hover" ([`AssetNode.tsx:8-10`](../../src/canvas/nodes/AssetNode.tsx#L8)); README line 48 agrees ([`README.md:48`](../../README.md#L48)). README lines 51 and 190 and CODE_TOUR line 139 still describe the old floating model — stale. The CSS class `.hover-preview` no longer exists in `styles.css` (only a comment mentions "hover-preview videos", [`styles.css:187`](../../src/styles.css#L187)). The file still type-checks, so nothing complains; it is dead code.

### 5.12 [`src/preview/PlayerModal.tsx`](../../src/preview/PlayerModal.tsx) — the modal player (NOT MOUNTED, DOES NOT TYPE-CHECK)

**Purpose (as written).** "The ONE real player in the app (double-click a card to open it). ← / → step through ready assets AND generated images in spatial order" ([`PlayerModal.tsx:1-6`](../../src/preview/PlayerModal.tsx#L1)).

| Export | What it does | Who mounts it |
| --- | --- | --- |
| `PlayerModal()` ([`:24-90`](../../src/preview/PlayerModal.tsx#L24)) | modal with `<video controls>`/`<img>`, arrow-key stepping, Copy path | **nobody** — no import anywhere in `src/` |

It reads `useApp((s) => s.playerNodeId)` and `s.openPlayer` ([`:25-26`](../../src/preview/PlayerModal.tsx#L25)) — **neither field exists in `AppState` any more** ([`appStore.ts:34-110`](../../src/state/appStore.ts#L34)). I ran `npx tsc --noEmit` to confirm: it reports `Property 'playerNodeId' does not exist on type 'AppState'` and the same for `openPlayer` (plus 3 similar errors in `NodeEditor.tsx` for `nodeEditor`/`setNodeEditor` and 2 in `docs/SourceEditor.tsx`). Because `npm run build` is `tsc --noEmit && vite build` ([`package.json:8`](../../package.json#L8)) and `tauri build` runs `npm run build` ([`tauri.conf.json:9`](../../src-tauri/tauri.conf.json#L9)), **a production build currently fails** on these dead files. `npm run dev` / `tauri dev` still work because Vite does not type-check.

**What replaced it.** Double-click now goes to `openMediaEditor(node)` ([`FlowCanvas.tsx:349-352`](../../src/canvas/FlowCanvas.tsx#L349) → [`openMediaEditor.ts:28`](../../src/canvas/openMediaEditor.ts#L28)), which "librarifies" the node (it makes a Library item that points at the node's *existing* `blobKey`/`posterKey` — no bytes are copied — warms the URL cache via `primePosterUrl` ([`:64-74`](../../src/canvas/openMediaEditor.ts#L64), [`:84-91`](../../src/canvas/openMediaEditor.ts#L84)), stamps the node with `libraryItemId` ([`:94`](../../src/canvas/openMediaEditor.ts#L94)) so the second double-click is instant) and opens the **Library editor** (`LibraryEditor`, [`LibraryView.tsx:866`](../../src/library/LibraryView.tsx#L866), mounted in [`BrollCanvasApp.tsx:77`](../../src/BrollCanvasApp.tsx#L77)) — chapter 11. The arrow-key "spatial walk" and "Copy path" from the modal have no live equivalent that I could find in the canvas path.

### 5.13 [`src/canvas/nodes/AssetNode.tsx`](../../src/canvas/nodes/AssetNode.tsx) — the dropped-media card

**Purpose.** Render one asset node in its three states — processing / ready / error — plus LOD, hover, badges and the output handle ([`AssetNode.tsx:1-13`](../../src/canvas/nodes/AssetNode.tsx#L1)).

| Export | What it does | Who uses it |
| --- | --- | --- |
| `AssetNode = memo(AssetNodeInner)` ([`:113`](../../src/canvas/nodes/AssetNode.tsx#L113)) | React Flow node component for `type: "asset"` | `FlowCanvas.tsx` `nodeTypes` |

Reading order inside (hooks first, always in the same order — React rule):
1. `lowDetail = useContext(LodContext)` ([`:29`](../../src/canvas/nodes/AssetNode.tsx#L29)).
2. `posterUrl = usePosterUrl(status === "ready" ? posterKey ?? blobKey : undefined)` ([`:30`](../../src/canvas/nodes/AssetNode.tsx#L30)) — passing `undefined` while processing means no storage read.
3. `useStackInfo(id)` ([`:31`](../../src/canvas/nodes/AssetNode.tsx#L31)) — pile count badge (chapter 10).
4. `hovered = useApp((s) => s.hover?.nodeId === id)` ([`:32`](../../src/canvas/nodes/AssetNode.tsx#L32)).
5. **LOD early return** ([`:34-36`](../../src/canvas/nodes/AssetNode.tsx#L34)) — a flat `asset-lod` div in `avgColor` (default `#3a3a44`).
6. `onEnter`/`onLeave` ([`:39-47`](../../src/canvas/nodes/AssetNode.tsx#L39)) — only ready, un-stacked **videos** report hover, and never while `interacting`.
7. The wrapper div gets class `asset-<kind>` and `rf-selected` when selected ([`:50-55`](../../src/canvas/nodes/AssetNode.tsx#L50)).
8. `processing` → `asset-card pending` with spinner ([`:57-62`](../../src/canvas/nodes/AssetNode.tsx#L57)); `error` → `asset-card broken` with the reason as `title` ([`:64-69`](../../src/canvas/nodes/AssetNode.tsx#L64)).
9. `ready` ([`:71-105`](../../src/canvas/nodes/AssetNode.tsx#L71)): badges (`NoteBadge`, like button unless stacked); then the **media slot** in priority order — hovered video → `<video className="poster" src={toMediaSrc(path)}>` ([`:89-90`](../../src/canvas/nodes/AssetNode.tsx#L89)); else poster URL → `<img className="poster" loading="lazy" decoding="async">` ([`:91-92`](../../src/canvas/nodes/AssetNode.tsx#L91)); else image with a path → `<img src={toMediaSrc(path)}>` ([`:93-94`](../../src/canvas/nodes/AssetNode.tsx#L93)); else the flat color div ([`:95-96`](../../src/canvas/nodes/AssetNode.tsx#L95)). Then flags `uploaded` / `session` / `dup` ([`:98-100`](../../src/canvas/nodes/AssetNode.tsx#L98)), the duration badge for videos ([`:101`](../../src/canvas/nodes/AssetNode.tsx#L101)), the name ([`:102`](../../src/canvas/nodes/AssetNode.tsx#L102)), the pile count ([`:103`](../../src/canvas/nodes/AssetNode.tsx#L103)).
10. A source `Handle` id `out` on the right ([`:108`](../../src/canvas/nodes/AssetNode.tsx#L108)) so media can feed generators (chapter 05/09).

CSS: card [`styles.css:182-186`](../../src/styles.css#L182), hover video sizing fix [`:187-189`](../../src/styles.css#L187) ("a bare `<video>` renders at natural pixels (2160px wide!)"), name/dur/flag [`:190-205`](../../src/styles.css#L190), pending/broken [`:206-210`](../../src/styles.css#L206), lod [`:212`](../../src/styles.css#L212), session flag offset [`:514`](../../src/styles.css#L514).

**Gotchas.**
- `loading="lazy"` + `decoding="async"` on the poster `<img>`: the browser only decodes posters near the viewport and off the main thread — a big win with thousands of cards.
- The hover `<video>` has **no `key`**, and React keeps the same DOM node when the branch stays the same; but the branch *switches* between `<video>` and `<img>` so React does unmount/mount — the decoder really is released on leave.
- The `(d as { blobKey?: string }).blobKey` cast ([`:30`](../../src/canvas/nodes/AssetNode.tsx#L30)) is there because `blobKey` was added to `AssetNodeData` later ([`types.ts:121-122`](../../src/types.ts#L121)); the cast is now unnecessary but harmless.

### 5.14 [`src/canvas/nodes/GenVideoNode.tsx`](../../src/canvas/nodes/GenVideoNode.tsx) — the generated-video card (inline hover video)

**Purpose.** "HOVERING plays the clip inline, muted, right inside the card — no floating preview. Only the hovered card ever mounts a `<video>`, so the one-decoder rule holds" ([`GenVideoNode.tsx:1-6`](../../src/canvas/nodes/GenVideoNode.tsx#L1)).

| Export | What it does | Who uses it |
| --- | --- | --- |
| `GenVideoNode = memo(GenVideoNodeInner)` ([`:134`](../../src/canvas/nodes/GenVideoNode.tsx#L134)) | node component for `type: "genVideo"` | `FlowCanvas.tsx` `nodeTypes` |

Differences from `AssetNode`:
- Two poster-store lookups: `posterUrl = usePosterUrl(d.posterKey)` (JPEG) and `clipUrl = usePosterUrl(d.blobKey)` (the webm) ([`:22-23`](../../src/canvas/nodes/GenVideoNode.tsx#L22)). Both come from the same blob store; the clip plays from an object URL, never from a path.
- Four statuses, not three: `queued` ([`:50-57`](../../src/canvas/nodes/GenVideoNode.tsx#L50)), `generating` ([`:58-65`](../../src/canvas/nodes/GenVideoNode.tsx#L58)), `failed` ([`:66-71`](../../src/canvas/nodes/GenVideoNode.tsx#L66)), ready ([`:72-126`](../../src/canvas/nodes/GenVideoNode.tsx#L72)). Chapter 09 owns the lifecycle.
- Media slot: `hovered && clipUrl` → `<video className="poster" src={clipUrl} muted autoPlay loop playsInline>` ([`:74-75`](../../src/canvas/nodes/GenVideoNode.tsx#L74)); else poster `<img>` ([`:76-77`](../../src/canvas/nodes/GenVideoNode.tsx#L76)); else flat color ([`:78-79`](../../src/canvas/nodes/GenVideoNode.tsx#L78)).
- Extra buttons: like, **Fullscreen** (`setFullscreen({ kind: "video", src: (d.src ?? posterUrl) })`, [`:98-108`](../../src/canvas/nodes/GenVideoNode.tsx#L98)), and Select/pick ([`:111-123`](../../src/canvas/nodes/GenVideoNode.tsx#L111)). Two handles: target `in`, source `out` ([`:128-129`](../../src/canvas/nodes/GenVideoNode.tsx#L128)).

**Gotcha (looks like a bug).** The Fullscreen button uses `(d as { src?: string }).src ?? posterUrl` ([`:103`](../../src/canvas/nodes/GenVideoNode.tsx#L103)). `GenVideoData` has no `src` field ([`types.ts:77-100`](../../src/types.ts#L77)), and `clipUrl` (the actual clip) is *not* used here — so unless something external stamps a `src`, fullscreen on a generated video opens the JPEG **poster** in a `<video>` element. I could not find any writer of `data.src` for genVideo nodes. `GenImageNode` correctly uses its image URL (`GenImageNode.tsx:90`).

### 5.15 [`src/canvas/LodContext.tsx`](../../src/canvas/LodContext.tsx) — one zoom subscriber for 2,000 cards

**Purpose.** "ONE component subscribes to the zoom level; nodes just read the boolean from context, so 2,000 cards don't each watch the viewport" ([`LodContext.tsx:1-6`](../../src/canvas/LodContext.tsx#L1)).

| Export | What it does | Who calls it |
| --- | --- | --- |
| `LOD_THRESHOLD = 0.28` ([`:10`](../../src/canvas/LodContext.tsx#L10)) | zoom below 28 % = low detail | internal |
| `LodContext = createContext(false)` ([`:12`](../../src/canvas/LodContext.tsx#L12)) | React context (a value any descendant can read without props) | `AssetNode`, `GenImageNode`, `GenVideoNode` |
| `LodProvider({ children })` ([`:14-17`](../../src/canvas/LodContext.tsx#L14)) | `useStore((s) => s.transform[2] < LOD_THRESHOLD)` from React Flow's internal store → provides the boolean | wraps `<ReactFlow>` in [`FlowCanvas.tsx:433`](../../src/canvas/FlowCanvas.tsx#L433) |

Why a context and not a hook in every card: a zustand selector that returns a boolean only re-renders subscribers when the boolean flips, so even 2,000 direct subscribers would be cheap on change — but each would still *run its selector* on every viewport tick (panning at 60 fps × 2,000). One subscriber + context means one selector run per tick, and a context update only when the value flips. The zoom range is `minZoom 0.05 … maxZoom 2.5` ([`FlowCanvas.tsx:525-526`](../../src/canvas/FlowCanvas.tsx#L525)), and a `ZoomBadge` shows the percentage ([`:258-261`](../../src/canvas/FlowCanvas.tsx#L258)).

**Gotcha.** README line 58 says off-screen nodes unmount via `onlyRenderVisibleElements` ([`README.md:58`](../../README.md#L58)). I grepped `src/` — that prop is **not** set anywhere today. Only LOD is live.

### 5.16 [`src/storage/storage.ts`](../../src/storage/storage.ts) — the poster half of the adapter

Chapter 04 explains the canvas half. For media, the relevant parts:

| Item | What it does |
| --- | --- |
| `StorageAdapter.getPoster(key): Promise<Blob|null>` ([`:23`](../../src/storage/storage.ts#L23)), `setPoster(key, blob)` ([`:24`](../../src/storage/storage.ts#L24)), `deletePoster(key)` ([`:25`](../../src/storage/storage.ts#L25)) | the blob-store contract. Comment: "Poster thumbnails, stored as raw bytes so any backend can hold them" ([`:22`](../../src/storage/storage.ts#L22)) |
| `PosterRecord { buf: ArrayBuffer; type: string }` ([`:32-35`](../../src/storage/storage.ts#L32)) | what actually sits in IndexedDB — bytes + MIME type, not a `Blob`. The test header explains: "Posters travel as ArrayBuffer records precisely so this works in any structured-clone environment" ([`storage.test.ts:1-4`](../../tests/storage.test.ts#L1)) |
| DB `broll-canvas`, object store `posters` ([`:37`](../../src/storage/storage.ts#L37), [`:44`](../../src/storage/storage.ts#L44)) | created on first open (version 1) |
| `IdbStorage.getPoster` ([`:80-84`](../../src/storage/storage.ts#L80)) | `get("posters", key)` → `new Blob([rec.buf], { type })` |
| `IdbStorage.setPoster` ([`:85-89`](../../src/storage/storage.ts#L85)) | `await blob.arrayBuffer()` → `put("posters", { buf, type }, key)` |
| `IdbStorage.deletePoster` ([`:90-93`](../../src/storage/storage.ts#L90)) | `delete("posters", key)` |
| `getStorage()` / `setStorage()` ([`:103-112`](../../src/storage/storage.ts#L103)) | the swappable singleton; ClipPilot passes its own adapter (`BrollCanvasApp` prop, [`BrollCanvasApp.tsx:38-40`](../../src/BrollCanvasApp.tsx#L38)) |

Round-trip test: [`storage.test.ts:43-53`](../../tests/storage.test.ts#L43) (with `fake-indexeddb`).

**Gotcha.** `db()` calls `openDB` on *every* operation ([`:39-47`](../../src/storage/storage.ts#L39)); `idb` makes this cheap but it is not cached. Also note the keys are flat strings with no namespace per canvas — that is why prefixes matter (section 5.3 table).

### 5.17 [`tests/format.test.ts`](../../tests/format.test.ts) and [`tests/gridPlace.test.ts`](../../tests/gridPlace.test.ts)

Both are pure-logic vitest tests (Node environment, see `vite.config.ts` `test.environment: "node"`), which is why only the DOM-free pieces of the pipeline have tests. Covered above in 5.4 and 5.8. The queue, probe and poster cache have **no direct tests**; they are exercised indirectly by `flowEngine.test.ts` which asserts `queuePending` returns to 0 after failures ([`flowEngine.test.ts:305`](../../tests/flowEngine.test.ts#L305), [`:328`](../../tests/flowEngine.test.ts#L328)), and `history.test.ts` uses `addAssetPlaceholders` + `hydrateAsset` directly ([`history.test.ts:45-46`](../../tests/history.test.ts#L45)).

---

## 6. How this part talks to the rest of the app

| This part → other part | Via what | Other end owned by |
| --- | --- | --- |
| `platform.listenForOsFileDrops` → `FlowCanvas` | callback with `(files, client)` → `ingestFiles` | chapter 05 |
| `DockBar` → `controller.importViaPicker` | direct call | chapter 06 |
| `controller.ingestFiles` → `canvasStore.addAssetPlaceholders`, `hydrateAsset` | store actions (the only two the pipeline uses; `hydrateAsset` is deliberately non-undoable) | chapter 04 |
| `controller` → `appStore.bumpQueue`, `toast` | store actions; read back by `StatusBar`, `EmptyHint` | chapter 04/06 |
| `controller`, `genFeature`, `libraryStore`, `promptsStore` → `storage.setPoster/getPoster` | `StorageAdapter` | chapter 04 |
| every card/tile → `posterUrls.usePosterUrl/peek/prime` | module cache | this chapter |
| `AssetNode`/`GenVideoNode` → `appStore.hover` | `setHover`; cleared by `setInteracting`/`setView`/`openInspector` | chapter 04 |
| `FlowCanvas` → `appStore.interacting` | `onMoveStart/End`, `onNodeDragStart/Stop` | chapter 05 |
| `LodProvider` → React Flow internal store | `useStore((s) => s.transform[2])` | chapter 05 |
| `FlowCanvas.onNodeDoubleClick` → `openMediaEditor` → `useLibrary.openEditor` | lazy import; uses `isDisplayable` as the gate | chapter 11 |
| `genFeature.addRefUploads`, `setFrameUpload`, `imageGenFeature.addRefUploads` → `controller.enqueueProbe` | exported function (same queue) | chapters 09/10 |
| `libraryStore` → `IngestQueue`, `probeAndPoster`, `primePosterUrl` | its *own* `new IngestQueue(2)` ([`libraryStore.ts:93`](../../src/library/libraryStore.ts#L93)) — so canvas and library probing can run 2+2 at once | chapter 11 |
| many buttons → `appStore.setFullscreen` → `FullscreenOverlay` | store slot | this chapter (viewer), callers in 06/10/11/13 |
| `Fullscreen` → `keymap.matchesKey`, `LibraryView.takeScreenshot` | `matchesKey` direct; `takeScreenshot` lazy import | chapters 15/11 |
| `canvasBridge.sendToLibrary`, `openMediaEditor` → `getPoster` + `primePosterUrl` | read canvas blobs; `canvasBridge` re-keys them for the library (`libmedia:`/`libposter:`), `openMediaEditor` reuses the node's existing keys | chapter 11 |
| `gallery/galleryMedia` → `peekPosterUrl` + its own `convertFileSrc` | sync lookups | chapter 13 |

Listeners/events in this area: the Tauri `onDragDropEvent` subscription (one, in `FlowCanvas`'s effect), the `window` `keydown` capture listener in `FullscreenOverlay` (only while open), and the `canvasStore.subscribe` autosave in `controller.ts`.

---

## 7. System design view

### 7.1 Patterns you can name

1. **Placeholder-then-hydrate (optimistic UI).** `addAssetPlaceholders` shows cards immediately; data fills in later. What it protects: perceived speed and a usable canvas during a 500-file import. What it costs: two `rev` bumps per file (more autosaves), and a short window where a card is "video" before `kindFromName` corrects it ([`canvasStore.ts:245`](../../src/state/canvasStore.ts#L245), [`controller.ts:264-266`](../../src/state/controller.ts#L264)).

2. **Bounded worker pool (`IngestQueue`).** A classic "N workers pull from a FIFO". Why here: decoders are the scarce resource, not CPU in general. Evidence: [`ingestQueue.ts:2`](../../src/media/ingestQueue.ts#L2), [`CODE_TOUR.md:75`](../../docs/CODE_TOUR.md#L75). Trade-off: no priority/cancel. `jobQueue.ts` shows what the next step looks like (lanes + narration).

3. **Content-addressed-ish blob store + memoized URL cache.** ("Content-addressed" means naming bytes by a hash of their content; here the keys are *ids* with a prefix, not hashes — hence "-ish".) Bytes live under stable string keys; the DOM layer gets URLs through one cache. Two layers, one direction: storage never knows about URLs, components never know about storage. What it protects: no repeated IndexedDB reads while panning; a single place to handle "no `createObjectURL` in tests". Trade-off: URLs are never revoked (memory grows with distinct keys viewed per session) and stale-URL bugs are possible when bytes are replaced under the same key (hence `replace`).

4. **Adapter / dependency inversion (`StorageAdapter`).** (Dependency inversion = the high-level code depends on an *interface* it owns, and the concrete implementation plugs into that interface — not the other way round.) Everything above calls `getStorage()`; ClipPilot can swap the adapter without touching the pipeline ([`storage.ts:1-6`](../../src/storage/storage.ts#L1), [`MERGE_CONTRACT.md:24-27`](../../docs/MERGE_CONTRACT.md#L24)). Storing `ArrayBuffer` not `Blob` keeps the contract portable.

5. **Single-slot UI state (pub/sub via zustand).** `hover`, `fullscreen` are each *one* nullable slot in `appStore`. Whoever writes the slot replaces the previous occupant. That is how "at most one hover `<video>`" and "one fullscreen viewer" are *structurally* enforced — not by a counter, but by there being only one place to stand.

6. **Single subscriber + context fan-out (`LodContext`).** One expensive subscription, broadcast as a cheap boolean.

7. **Platform seam (`platform.ts`).** All "how do I get files from the OS" differences (Tauri vs browser) are hidden behind `DroppedFile` and `toMediaSrc`. The rest of the pipeline is identical in both modes.

### 7.2 The four README "performance rules" — what the code actually enforces today

README says ([`README.md:190`](../../README.md#L190)): "asset cards never contain `<video>` elements; there is exactly one hover player and one modal player; imports run through a small queue; far zoom renders flat rects."

| Rule | Status today | How / where |
| --- | --- | --- |
| 1. Asset cards never contain `<video>` | **Changed.** A card *does* contain a `<video>` — but only the single hovered, ready, un-stacked video card, and only while not interacting. | `AssetNode.tsx:41, 89-90`; `GenVideoNode.tsx:33, 74-75`; the `hover` single slot in `appStore.ts:51,156`; README line 48 states the new rule; AssetNode's header too. CODE_TOUR 139 and README 190 are stale. |
| 2. Exactly one hover player + one modal player | **Partly true, differently.** Hover: yes — one inline `<video>` at most, because `hover` is one slot. Modal: `PlayerModal` is dead (not mounted, does not type-check). The "one viewer" roles today are `FullscreenOverlay` (one `fullscreen` slot) and the Library editor opened by double-click. Other live `<video>` mounts exist in their own surfaces: Library card hover (`LibraryView.tsx:378`, gated by `hoveredId` — also a single slot), Library editor (`:1152`), docs `ClipCard` hover (`DocsView.tsx:598`, local state — so several could play if you hover fast, but only one at a time per mouse), docs `MediaPreview` (`:85`). `RightPanel.tsx:291` and `NodeEditor.tsx:138` contain `<video>` but neither component is mounted. | see the `<video` grep in section 8 |
| 3. Imports through a queue | **True.** `new IngestQueue(2)` in `controller.ts:252`; library has its own in `libraryStore.ts:93`. Generation uses `jobQueue.ts`. | — |
| 4. Far zoom renders flat rects | **True.** `LOD_THRESHOLD 0.28`, `LodProvider`, early returns in all three media card components. (`onlyRenderVisibleElements` from README 58 is *not* set.) | — |

### 7.3 What the design protects, in one line each

- **Main thread**: probing awaits browser events; drawing a 340 px canvas is ~ms; JPEG encode is async (`toBlob`).
- **Decoders**: ≤2 probing + ≤1 hover + ≤1 fullscreen (+ library/docs surfaces when those tabs are open).
- **Memory**: 340 px posters (~10–30 KB each), object URLs cached once per key.
- **Disk/IndexedDB**: poster bytes written once; canvas JSON stores keys only.
- **Undo correctness**: placeholders are one snapshot; hydration is not (so Ctrl+Z removes the drop, not the thumbnail).
- **Offline/desktop reality**: no network, no ffmpeg; WebView2 decodes what it can; failures become red cards with a reason, "never a silent blank" ([`CODE_TOUR.md:78`](../../docs/CODE_TOUR.md#L78)).
- **Browser demo**: identical code path with blob URLs; `ephemeral` flags and the `session` badge make the limits visible.

### 7.4 How you would extend it

- **Add a new file type** (say `.avif`): add the extension to `IMAGE_EXT` in [`format.ts:12`](../../src/utils/format.ts#L12) *and* to the dialog filter in [`platform.ts:45`](../../src/platform/platform.ts#L45). Nothing else changes — `probeImage` is generic.
- **Change poster size/quality**: `POSTER_MAX` ([`probe.ts:17`](../../src/media/probe.ts#L17)) and the `0.72` in [`probe.ts:59`](../../src/media/probe.ts#L59). Old posters stay as they were (keys do not encode the size); bump `SCHEMA_VERSION` and re-probe in a migration if you need uniformity.
- **Change concurrency**: the `2` in [`controller.ts:252`](../../src/state/controller.ts#L252) (canvas) and [`libraryStore.ts:93`](../../src/library/libraryStore.ts#L93) (library) — they are independent.
- **Add a new blob consumer** (e.g. a new tab showing posters): pick a new key prefix, write with `setPoster` + `primePosterUrl`, read with `usePosterUrl`. Never hand-roll `URL.createObjectURL`.
- **Add a new media node type**: give it `status`, `avgColor`, `posterKey`/`blobKey`; read `LodContext` first; use `usePosterUrl`; for video, follow the `hovered && url ? <video> : <img>` pattern and report hover only for videos; add it to `isDisplayable`/`useDisplayable` so double-click and panels work; add its color to `minimapColor`.
- **Delete posters with nodes**: today nobody calls `deletePoster` for canvas nodes. A hook in `canvasStore.deleteSelected` (or an orphan sweep at boot) would be the place.

---

## 8. Things that trip people up

1. **Dead preview files.** `src/preview/HoverPreview.tsx` and `src/preview/PlayerModal.tsx` are not mounted anywhere. `PlayerModal.tsx` (and `canvas/NodeEditor.tsx`, `docs/SourceEditor.tsx`) reference store fields that no longer exist, so **`tsc --noEmit` fails (7 errors) and therefore `npm run build` / `tauri build` fail** until those files are deleted or fixed. Dev mode hides this because Vite does not type-check.
2. **Stale docs.** README 51/52/58/190 and CODE_TOUR 45/139 describe the old floating hover preview, the player modal, `onlyRenderVisibleElements`, and "only platform.ts touches Tauri". Trust the code: inline hover `<video>` in cards; double-click → Library editor; 9 files import `@tauri-apps`.
3. **`poster` means "blob".** The `posters` store holds JPEG posters *and* full generated images/clips *and* library media *and* prompt images. `usePosterUrl(d.blobKey)` giving you a whole webm is normal.
4. **`peekPosterUrl` can be `null` legitimately.** It is a cache peek, not a fetch. If a surface shows nothing for a key, someone forgot to `getPosterUrl`/`primePosterUrl` it (see the library's warm-up at [`libraryStore.ts:233-235`](../../src/library/libraryStore.ts#L233)).
5. **Browser demo files die with the tab.** `ephemeral` asset nodes keep their *poster* (saved to IndexedDB) but the `blob:` path in the canvas JSON is dead on reload — hover and fullscreen will silently fail. The `session` badge is the only warning.
6. **Codec ≠ file.** `.mkv`/HEVC red cards are WebView2's decoder, not corruption ([`README.md:188`](../../README.md#L188)). The tooltip carries the exact message from [`probe.ts:75`](../../src/media/probe.ts#L75).
7. **20-second timeouts** per probe step. A network drive that stalls can make a 500-file drop look "stuck" at two cards for up to 40 s each — that is `withTimeout` doing its job, not a hang.
8. **DPR on drop.** Tauri gives physical pixels; forgetting the `/ devicePixelRatio` would place cards off by 25–100 % on scaled Windows displays ([`platform.ts:84-86`](../../src/platform/platform.ts#L84)).
9. **HTML5 drag-and-drop is forbidden** inside the app on Windows because the Tauri drop handler eats those events ([`platform.ts:6-10`](../../src/platform/platform.ts#L6)). If an in-app drag "does nothing", that is why.
10. **Hover while dragging.** `setInteracting(true)` clears `hover` ([`appStore.ts:155`](../../src/state/appStore.ts#L155)) and `onEnter` refuses while interacting — so no `<video>` mounts mid-pan. If you add a new interaction, wire it to `setInteracting`.
11. **`hydrateAsset` is not undoable on purpose.** Do not "fix" it by adding a snapshot — you would create one undo step per probe result.
12. **The queue never forgets a job.** Undoing a drop does not cancel probes; posters for deleted nodes still get written (tiny leak, see 5.2).
13. **`GenVideoNode` Fullscreen uses `d.src ?? posterUrl`**, not `clipUrl` ([`GenVideoNode.tsx:103`](../../src/canvas/nodes/GenVideoNode.tsx#L103)). I could not find anything that sets `data.src`, so this likely opens the poster, not the clip.
14. **`spatialOrder` in `displayable.ts` is exported but unused**; `PlayerModal` has a private copy.
15. **`IngestQueue.onPending` is effectively unused**; the visible counter is `appStore.queuePending`, bumped by hand (+n before, −1 per job).
16. **`contentHash` on `AssetNodeData`** is reserved and unused ([`types.ts:149-150`](../../src/types.ts#L149)).
17. **Windows paths in keys.** Posters are keyed by node id, not path, so backslashes never reach IndexedDB keys; but `dup` detection compares raw `path` strings ([`canvasStore.ts:233-237`](../../src/state/canvasStore.ts#L233)) — the same file dropped via a different path spelling (e.g. `C:\x` vs `C:/x`) is not a dup.
18. **A stray block in `controller.ts`.** Line [`128`](../../src/state/controller.ts#L128) reads `await openCanvas(target);  {` — a bare `{ … }` block after the statement. It is valid JS and harmless, just odd formatting (chapter 04 territory).

---

## 9. Check yourself

1. **Why does a dropped file's card appear before its thumbnail exists?**
   Because `ingestFiles` calls `addAssetPlaceholders` synchronously (spinner cards, one undo snapshot) and only then queues the slow probe; `hydrateAsset` fills the card in later.

2. **What does `toMediaSrc` return in Tauri vs browser mode, and why does it need to exist?**
   Tauri: an asset-protocol URL from `convertFileSrc(path)`; browser/ephemeral: the `blob:` URL unchanged. `<img>`/`<video>` cannot load a disk path, only a URL.

3. **How many probes run at once, where is that number, and what happens to the rest?**
   Two — `new IngestQueue(2)` in `controller.ts:252`. Others sit in the `waiting` array; `pump()` starts the next when one finishes.

4. **Walk through `probeVideo` in five steps.**
   Offscreen `<video>` → wait `loadedmetadata` (20 s) → seek to `min(1, 10 %)` → `drawPoster` (340 px canvas, 1×1 average, JPEG 0.72) → clear `src` + `load()` to free the decoder.

5. **What exactly is stored in IndexedDB for a poster, and under what key?**
   `{ buf: ArrayBuffer, type: "image/jpeg" }` in the `posters` store under `poster:<nodeId>` (assets) — and other prefixes for generated/library/prompt blobs.

6. **Why is a poster's object URL never revoked?**
   Cards mount/unmount constantly while panning; a cached URL per key avoids re-reading storage and re-creating URLs. The cost (a few MB) is accepted in the `posterUrls.ts` header.

7. **What guarantees at most one hover `<video>` on the canvas?**
   `appStore.hover` is a single nullable slot; each card renders `<video>` only when `hover.nodeId === id`; `setInteracting(true)` clears it.

8. **Is the README's "asset cards never contain `<video>`" true today?**
   No. The hovered ready video card mounts one inline `<video>`. The live rule is "only the hovered card ever mounts a `<video>`" (`AssetNode.tsx:8-10`, README 48).

9. **What does zooming below 28 % do, and why is only one component watching the zoom?**
   `LodProvider` flips `LodContext` to `true`; every media card returns a flat `avgColor` div. One subscriber avoids 2,000 selectors running per viewport tick.

10. **What do `ingest.dropped` and `ingest.job` tell you in the console?**
    `ingest.dropped {count}` — how many media files passed the filter; `ingest.job {path, ms, ok[, message]}` — per-file probe time and success, or the error shown on the red card.

11. **Which part of a drop is undoable?**
    Only the placeholder insertion (one snapshot). Hydration is background data and takes no snapshot.

12. **Why do `PlayerModal.tsx` and `HoverPreview.tsx` still exist if nothing uses them, and what is the practical consequence?**
    They are leftovers from an earlier design; `PlayerModal` references removed store fields, so `tsc` fails and a production build breaks until they are removed or updated.
