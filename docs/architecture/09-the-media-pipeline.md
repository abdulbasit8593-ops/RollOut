# 9. The media pipeline: handles, pictures, the media scheduler, waveforms, playback clocks and the colour grade

## Purpose

This part is everything that happens to a picture, a clip or a sound between the moment it enters the app and the moment it is on the screen. It answers seven questions: where do the bytes live, when can a card's media be used, how big a picture does a card need, who decides when derived media (a thumbnail, a graded picture, a waveform) is made, how does a hover play a clip without a blank frame, how does a playhead move without re-rendering React, and how can a clip be trimmed, sped up and colour-graded without ever changing the file.

The goal is the owner's first requirement: **nothing may lag**. A canvas of hundreds of clips must open, pan and switch tabs as if the clips were plain rectangles. A hover must never flash an empty frame. A video playing in the Inspector must cost the canvas nothing. A slider drag must move the preview at frame rate and cost one undo step. A colour grade must look in the preview exactly as it will look in the export. And the machine has only a few hardware video decoders, so the app may never open more than a handful of `<video>` elements at once.

We achieve this with a few ideas, each applied everywhere:

- **Move handles, not bytes.** A *handle* is a small JSON record that says where bytes live (a blob-store key, a disk path or a session URL). The bytes are written exactly once.
- **A picture is never bigger than it needs to be.** Every card picture comes in three *tiers*: the card's average colour (far zoom-out), a 480 px thumbnail (every normal card), or the 1280 px poster (deep zoom, the Inspector, fullscreen). One pure function picks the tier from the card's size, the *settled* zoom and the screen's pixel density.
- **One writer, one queue.** Every picture is written by one function (`storePicture`). Every piece of derived media is made by one prioritised, bounded, cancellable queue (the *media scheduler*): cards in view first, nothing new during a gesture or playback, results handed to React at most once per frame.
- **One card media layer.** A card never touches `<img>`, `<video>` or a URL hook itself. It hands a description of its media (`cardMediaOf`) to `CardMedia`, which draws the picture (decoded before it is shown), the hover video (revealed on its first frame) or the waveform.
- **A playhead is a clock, not state.** Playback publishes the time to a plain signal that drawers read imperatively; React and the stores see only discrete events (play, pause, seek).
- **Parameters, not new files.** Trim, speed and the colour grade are numbers on the node; the grade is baked into one look-up table that the preview and the export both apply.
- **Readiness is a fact.** Whether a card's media can be used is decided by what the card carries (a handle, its metadata read, not broken), never by a status word.

Measured at 400 cards on the release build: a cold canvas open reads 14 pictures (the cards in view, at the thumbnail tier); a warm open reads none; a hover shows 0 blank frames; a pan while the Inspector plays a clip runs at the display's 165 fps with 0 store writes. Every number the pipeline cares about is readable on the Processes tab's Media card and in the debug HUD, so the rules are checkable, not just intended.

## Words you need

| Term | Meaning |
| --- | --- |
| Media plane | The set of rules and modules that move media around the app without moving bytes. |
| Blob store | The one IndexedDB store of raw bytes (`getStorage().setPoster(key, blob)` / `getPoster(key)`); it holds every generated clip, image, poster, thumbnail, waveform and screenshot under an opaque key. |
| Handle (`MediaHandle`) | A small record that names where bytes live: `{ src: "blob", key }`, `{ src: "file", path }` or `{ src: "ephemeral", url }`. Never the bytes. |
| `MediaMeta` | Facts carried beside a handle: `kind`, `durationSec`, `width`, `height`, `avgColor`, `posterKey`, `contentHash`, `tags`, `categories`. |
| Readiness facts | What a card's data says about its media: it names its bytes (a handle), its metadata has been read (no `needsProbe`), it is not broken (no `unreadable`). `isMediaReady(node)` checks all three. |
| Poster | The 1280 px JPEG still of a clip (or the stored picture of an image). The *source* of every smaller picture; shown itself only by the Inspector, the fullscreen viewer and a card at deep zoom. |
| Thumbnail (`thumb:<sourceKey>`) | The 480 px WebP copy of a poster or of an image's own bytes, stored once in the blob store. Every normal card shows it. |
| Source key | The blob key of the 1280 picture a thumbnail is made from: the card's poster key, or an image's own blob key. |
| Picture tier | Which picture a card shows: `color` (its average colour), `thumb` (the 480 px thumbnail) or `poster` (the 1280). Chosen by `pictureTier`. |
| Settled zoom / settled view | The canvas viewport as it is when no gesture runs. Published only when a pan, zoom or drag has ended, never per frame. |
| Device pixel ratio (DPR) | How many screen pixels one CSS pixel covers (2 on a typical 4K laptop). |
| Probe | Learning a file's facts (duration, size, average colour) and drawing its poster and thumbnail with an offscreen `<video>` or `Image`. Runs inside the webview; no ffmpeg. |
| Ingest queue | A tiny pool that runs at most two probes at once and queues the rest. |
| Probe cache | A record per file (`path + size + mtime`) of a past probe's result, so a re-drop never touches a decoder. |
| `storePicture` | THE picture writer: stores the bytes once, primes their URL, and stores, primes and indexes the thumbnail (or asks the scheduler to make it). |
| Thumb index | The session's in-memory set of every `thumb:` key, loaded with one key-only listing, so "does this thumbnail exist?" never reads IndexedDB. |
| Media scheduler | The one queue that makes derived media (picture URLs, thumbnails, graded pictures, waveforms, poster repairs). Components *declare* what they need; the scheduler decides when it runs. |
| Need / owner | A *need* is a job a component wants done; the *owner* is the name it is declared under (a node id, or `<surface>:<id>:<useId()>`). Declaring again replaces the owner's needs; unmounting releases them. |
| Lane | A class of work with its own concurrency limit: `io` 6, `encode` 2, `gpu` 1, `decode` 1, `worker` 1. |
| Priority | `interactive` (0: selected or hovered), `visible` (1: in view), `near` (2: within one view-size), `background` (3: anywhere else, idle time only). |
| Busy | A drag, pan or zoom in flight, or the Studio transport playing. Heavy jobs are not started while busy. |
| Idle slice | A moment the browser reports as idle (`requestIdleCallback`); background jobs start only there. |
| Frame flush | The one `requestAnimationFrame` callback per frame that hands every finished job's result to its listeners, so a screen of cards commits once. |
| Job key | The dedupe key and result key of a job: the source wrapped in the job's name, closed by `)` — `picture.thumb(<src>)`, `makeThumb(<src>)`, `graded(<src>)(<tier>:<hash>)`, `peaks(<handleId>)`. |
| Back-fill | The background job that makes the missing thumbnails of an open canvas in idle time, cards in view first. |
| Card media layer | `src/media/card/`: `cardMediaOf`, `CardPicture`, `CardMedia`, `CardWave` and the hooks behind them. The only way a card draws media. |
| `cardMediaOf(node)` | The ONE description of what a card shows (its picture key, clip, sound, colour, grade, hover rule, repair), from its own data and its manifest's `ui.media`. |
| Decode before swap | A new picture URL replaces the shown one only after the browser has decoded it (`img.decode()`), so no empty frame is ever painted. |
| Hover intent | The rule that decides a card is really hovered: 150 ms over it, after a real pointer move, never during a gesture. One app instance (`cardHover()`). |
| `requestVideoFrameCallback` (rVFC) | A browser callback that fires when a video frame has been presented on screen. |
| Object URL | A `blob:` URL the browser mints for in-memory bytes so an `<img>` or `<video>` can load them. |
| URL cache | The kernel map from blob-store key to object URL: one URL per key per session, never revoked. |
| Foreign URL | An object URL minted outside the URL cache that registers itself so the media statistics still count it. |
| Video slot | One mounted decoder (a `<video>` or `<audio>` element, on screen or offscreen). Every mount reports one; the count is an instrument. |
| `MediaView` | The one preview box. It shows the real bytes of a node for the Inspector, the fullscreen viewer and the Library's preview pane. |
| Yield | When `MediaView` is told another surface needs the decoder, it shows the poster instead of a `<video>` and gives up its grade lease. |
| Play clock | A plain signal that carries a playhead (`clocks.inspector`, `clocks.transport`, `clocks.hover`): one driver publishes, readers draw imperatively. |
| Driver | The one surface allowed to move a clock. The newest driver wins; the old one goes inactive. |
| Peaks record | A clip's waveform persisted in the blob store as `peaks:<mediaKey>`: 640 numbers (0…1), 2.5 KB. |
| `DEFERRED` | The waveform answer for a card whose waveform does not exist yet and may not be decoded in the page: the card draws a dotted line. |
| Live edit | The value of a slider while it is being dragged. It lives in `useLiveEdit`, not in the canvas store, so a drag costs no store writes and no undo steps. |
| Trim | The playable window of a clip, `{ inSec, outSec }` in seconds of the original clip. Absent = the whole clip. |
| Grade / adjust | The colour numbers on a node (`node.data.adjust`), shaped by `AdjustSchema`. Every value `0` = "as shot". |
| LUT | A look-up table: a 33 × 33 × 33 grid of colours that answers "what does this input colour become?". One LUT = one grade. |
| Renderer | The one WebGL2 canvas that paints media through a LUT. Surfaces lease it with `claim` / `release`. |
| Graded picture | A card's tier picture rendered through its grade, kept as an object URL in memory only. |
| Media pool | The list of ready media on the open canvas (videos, audio, images) as handles + facts; what the Studio's Media pane reads. |
| Sound as media | The rule that an audio card is a media card: `mediaTypeOf` answers `audio`, the pool lists it, `MediaView` shows an `AudioView` for it. |
| Average colour (`avgColor`) | One CSS colour per media, computed at probe time: the colour tier, the zoomed-out tile, and what a card shows when its picture cannot be shown. |

## How it works

### The shape of the plane

```text
                                   src/kernel/protocol/media.ts
                                   MediaHandle · MediaMeta · handleId
                                              │
 ┌────────────────────────────────────────────┼─────────────────────────────────────────────┐
 │ src/kernel/media/  (no DOM, no Tauri, no React)                                          │
 │  urlCache      key → object URL, once per session, never revoked; getMany = one read     │
 │  probeCache    path|size|mtime → { meta, posterKey }  (kernel database)                  │
 │  videoSlots    every mounted decoder counts                                              │
 │  pool          isMediaReady · readyVideoPool(nodes) → handles + facts                    │
 │  pictureKeys   thumb:<src> · peaks:<mediaKey> · pictureSourceKey                         │
 │  scheduler     needs → lanes → one flush per frame        (createMediaScheduler)          │
 │  playClock     clocks.inspector · clocks.transport · clocks.hover                        │
 │  mediaService  url(h) · posterUrl(h) · meta(h) · pool() · stats()                        │
 └────────────────────────────────────────────┬─────────────────────────────────────────────┘
                                              │ injected by src/media/mediaWiring.ts
                                              │ (the blob store, the asset protocol, the canvas nodes,
                                              │  rAF / idle / busy for THE app scheduler, the grade stats)
 ┌────────────────────────────────────────────┼─────────────────────────────────────────────┐
 │ src/media/  (the DOM half)                                                               │
 │  probe.ts + ingestQueue.ts         facts + the 1280 poster + its 480 thumbnail           │
 │  pictures.ts                       storePicture: THE picture writer                      │
 │  thumbs/                           the thumb index · the worker encoder                  │
 │  tiers.ts                          pictureTier · isLowZoom · pixelScale                  │
 │  jobs/                             picture · makeThumb · graded · posterRepair · filePicture · peaks │
 │                                    · the back-fill                                       │
 │  card/                             cardMediaOf · CardPicture · CardMedia · CardWave      │
 │                                    · usePicture / usePeaks · hover intent · priority     │
 │  ensurePoster.ts / repairPoster.ts a poster always exists                                │
 │  MediaView / AudioView / Fullscreen the preview surfaces                                 │
 │  playbackLoop.ts / useClock.ts     the one loop over a playing element; clock readers    │
 │  waveform.ts                       the in-page decode, private to the peaks job          │
 │  editSchema.ts                     trim + speed ranges                                   │
 │  grade/                            schema → bake → LUT → the one renderer → overlay      │
 └──────────────────────────────────────────────────────────────────────────────────────────┘
```

The kernel half may import neither `src/storage/` nor `src/platform/`, so the app facts it needs are injected once, at module evaluation, by [mediaWiring.ts](../../src/media/mediaWiring.ts): how to read a blob (one key, or many in one transaction), how to turn a disk path into a URL, the open canvas's nodes, the grade statistics, and the browser's frame, idle and busy signals for the scheduler. The reason: the kernel must stay testable in Node with no DOM, and swappable in tests (`createUrlCache({ readBlob })`, `createMediaScheduler(fakeDeps)`). The media *jobs* are registered separately, by `armMediaJobs()`, which the app shell calls once — so a test that merely imports a media module starts no idle timers and reads no IndexedDB.

### Handles: how every layer refers to bytes

`MediaHandleSchema` in [media.ts](../../src/kernel/protocol/media.ts) is a discriminated union on `src`:

| Handle | Example | Meaning |
| --- | --- | --- |
| `{ src: "blob", key }` | `{ src: "blob", key: "genvid:genvid_abc" }` | bytes in the blob store; the key is opaque and may nest (`poster:genvid:<id>`, `poster:h:<hash>`, `thumb:poster:h:<hash>`) — nothing splits a key on `:` |
| `{ src: "file", path }` | `{ src: "file", path: "C:\\clips\\a.mp4" }` | a file on disk; plays through the Tauri asset protocol (`convertFileSrc`), never read into memory for display |
| `{ src: "ephemeral", url }` | `{ src: "ephemeral", url: "blob:http://…" }` | a browser-mode session URL; it dies on reload, so it is never persisted |

`handleId(h)` = `<src>:<locator>` is the stable map key. `MediaMeta` travels beside a handle, never inside it — the handle says *where*, the meta says *what*. A disk path is canonicalised (forward slashes, lower-cased drive letter — `canonicalPath`) so one file has one identity.

The service ([mediaService.ts](../../src/kernel/media/mediaService.ts)) is the one door for plugins and agents:

```ts
await mediaService.url(h);        // blob → the cached object URL · file → fileUrl(path) · ephemeral → the url
await mediaService.posterUrl(h);  // poster:* keys as-is · poster:<key> for stored clips · the probe cache for files
await mediaService.meta(h);       // facts from the probe cache (files); null when never probed
mediaService.pool();              // every READY video / audio / image of the open canvas
mediaService.stats();             // the instruments (below), including stats().scheduler
```

### Readiness: a fact, never a word

"Can this card's media be used?" has one answer, in [pool.ts](../../src/kernel/media/pool.ts):

```text
isMediaSettled(data)  =  no needsProbe  AND  not unreadable          (the facts, without the handle)
isMediaReady(node)    =  handleOf(data) !== null  AND  isMediaSettled(data)
isReadyVideo / isReadyAudio / isReadyImage  =  isMediaReady  +  their kind
```

`needsProbe: true` is written when a dropped file's card is born and deleted when its probe settles; `unreadable: true` is written when a probe fails. No node data carries a status word. Every reader asks these predicates: the pool, the right-click menus, Send to Library, the poster sweep, the fullscreen viewer. `isDisplayable(node)` ([displayable.ts](../../src/preview/displayable.ts)) is "the node carries media by its manifest (`mediaTypeOf`) AND (its media is ready OR a plugin registered its own preview for it, `previewFor`)" — the sequence card has its own preview but carries no media, so it stays false. `cardMediaOf(node).ready` uses `isMediaSettled`, because a mirrored sound card may draw its *source's* bytes while it names none of its own. An agent reading `graph.get` sees the derived `mediaReady` on media nodes ([chapter 17](17-agents-and-automation.md)), never a raw word.

### Ingest: the life of a dropped file

```text
OS drop / Import picker
  → platform.listenForOsFileDrops → controller.ingestFiles(files, origin)
  → filterMedia (non-media files → one toast) · ingest.dropped event
  → canvasStore.addAssetPlaceholders   cards appear INSTANTLY in an 8-column grid (gridPlace.ts),
                                       each born through createNode("asset") with
                                       kind = kindFromName(name) ?? "video" and needsProbe: true (no status word)
  → workPending(+n)                    the shell's busy counter
  → enqueueProbe(created)              captures the open canvas NOW; one kernel run per card:
                                       createRun({ kind: "ingest.probe", nodeIds: [id], canvasId, lane: "ingest", verb: "Reading" })
                                       — the card's pill says Queued
       IngestQueue(2): two probes at a time, the rest wait
       ├─ runRegistry.started(runId)            a queue slot opened: Queued → Reading
       ├─ identify(file)                        ephemeral → null (never cached); browser File → size + lastModified;
       │                                        disk path → ONE stat() inside the job
       ├─ probeCache.lookup(path, size, mtime)  HIT and its shared poster still exists →
       │                                          settle from { meta, posterKey } — no <video> created;
       │                                          storePicture({ sourceKey }) makes the thumbnail only if the index lacks it
       │                                        stale hit (poster gone) → forget it, probe again
       ├─ probing.get(cacheKey)                 two cards of ONE file dropped together share ONE decode
       ├─ probeAndPoster(src, kind)             an offscreen <video> (slot "probe") or Image → poster + thumb + facts
       ├─ storePicture({ sourceKey: posterKey, bytes: poster, thumb })
       │                                        posterKey = poster:h:<hash> (content-keyed) or poster:<nodeId>;
       │                                        the poster and its 480 px thumbnail stored, primed, indexed
       ├─ probeCache.remember(...)              so the next drop of this file probes nothing
       └─ settle (one settleNodeRuns per canvas per frame — createSettleBatch)
              done:   { width, height, durationSec?, posterKey, avgColor } + needsProbe deleted + the box from withGeometry
              failed: needsProbe deleted + unreadable: true + lastRun failed
          on the CAPTURED canvas, open or closed; only then the run → done / failed
  → ingest.probed { nodeId, ok, ms, cached } · workPending(−1)
```

The settle goes through the one terminal writer (`settleNodeRuns`, [chapter 05](05-state-controller-and-storage.md)): the open canvas in one store write without an undo snapshot, a closed canvas's stored document if the user switched canvases while the probe ran. The settles of one frame are batched into one writer call per canvas (`createSettleBatch` in [settleBatch.ts](../../src/state/settleBatch.ts)), so fifty cache hits are one store commit. The settle patch carries only the facts the probe knows (an image has no duration), because an `undefined` in a settle patch deletes a key. The card's box comes from `withGeometry` on the media card's manifest (the size rule switches on `kind` and the pixel size), never from a literal.

After every canvas open, `sweepUnprobed` looks at every card still marked `needsProbe` that no run is reading. A disk file is enqueued again (the probe cache answers without a decoder when the file is unchanged); a session file — a browser drop whose `blob:` URL died with the reload — settles failed with `SESSION_FILE_GONE` ("This session's file is gone — drop it again.") and `unreadable`.

### The probe

The probe ([probe.ts](../../src/media/probe.ts)) is `probeAndPoster(src, kind)`. For a video it creates a muted offscreen `<video>`, waits for metadata (20 s timeout), seeks to 1 s — or 10 % of a very short clip — and draws the frame. A near-black frame (every channel below 18) on a clip longer than two seconds gets one more try at a quarter of the clip, because many clips fade in from black and a black poster tells the user nothing. The frame is downscaled **step by step** (halving with high-quality smoothing until the next halving would undershoot) to a longest edge of `POSTER_MAX` = 1280 px — never upscaled — and encoded as JPEG at `POSTER_QUALITY` = 0.9. One more step down the same halving chain gives the 480 px **thumbnail** (`THUMB_EDGE`), encoded as WebP at 0.8 (JPEG where WebP cannot be written): a dropped file needs no second decode for its card picture, and a thumbnail that fails to encode costs nothing (the scheduler makes it later). A 1 × 1 draw gives `avgColor`; that readback is guarded, so a tainted canvas (a foreign origin without CORS) costs the colour, never the poster. `crossOriginFor(src)` asks for CORS only off-origin. The `finally` removes the `src`, calls `load()` to free the decoder and releases the slot — a cancelled or failed probe never leaks a decoder. An image probe is the same without the seek.

The queue ([ingestQueue.ts](../../src/media/ingestQueue.ts)) is a 47-line pool: `enqueue(task)`, a `pump()` that runs while `running < concurrency`, and `onPending`. Two instances exist — the controller's canvas queue and the Library plugin's probe queue — so up to four probe decoders can be in flight beside the on-screen ones.

The probe cache ([probeCache.ts](../../src/kernel/media/probeCache.ts)) keys on `hashString(canonicalPath|size|mtime)` (cyrb53, a fast non-cryptographic hash) and stores `{ meta, posterKey, cachedAt }` in the kernel database. Posters of dropped files are **content-keyed** (`poster:h:<hash>`), so every card of the same file shares one poster record, one thumbnail and one URL. `meta(fileHandle)` answers across sessions through a persisted path index. Two caveats are by design: a file rewritten in place with the same length and a preserved mtime serves the old facts until it is re-saved, and a symlink is a second path with its own record.

### Picture tiers: never bigger than needed

[tiers.ts](../../src/media/tiers.ts) holds one pure function:

```text
pictureTier({ cssLongEdge, zoom, pixelScale, prev })

  zoom (the SETTLED zoom; 1 off the canvas)
     isLowZoom(zoom, prev === "color")         below 0.25 → "color"; stays "color" up to and including 0.32
  need = cssLongEdge × zoom × pixelScale       the device pixels the card's long edge covers
     need > 480 × 1.5 = 720  → "poster"        (from "poster": stays until need ≤ 480 × 1.25 = 600)
     otherwise               → "thumb"

  pixelScale(dpr, uiScale) = dpr × (uiScale.mode === "css" ? pct / 100 : 1)
     the Tauri WebView zoom is already inside devicePixelRatio; the CSS-zoom fallback is not
```

Examples: a 272 × 189 card at zoom 1 needs 272 px at DPR 1 and 544 px at DPR 2 — the thumbnail either way. The same card at zoom 3 needs 816 px — the poster. A 172 × 330 portrait card at zoom 1 on a DPR 2 screen needs 660 px: still the thumbnail (under 720). Both boundaries have **hysteresis** (a different threshold to leave than to enter), so a card that sits on a boundary never flips back and forth. The zoom pair is THE pair the canvas's level of detail uses (`isLowZoom`, read by the node shell's `lod.ts`, [chapter 06](06-the-canvas.md)): when the canvas goes `lod-low`, the card is its colour tile and the whole media layer is `display: none` but still mounted, so the decoded picture is still there when the zoom comes back.

The zoom comes from the **settled view** ([settledZoom.ts](../../src/canvas/settledZoom.ts)): the canvas store's committed viewport, published only when `useApp.interacting` and the wheel engine are both quiet. It is written when a move ends, never per frame, so no tier changes during a pan or a pinch and a gesture costs the cards nothing. The UI scale's mode (`webview`, `css` or `none`) comes from [uiScale.ts](../../src/shell/uiScale.ts) (`useUiScale`, `uiScaleInfo`).

### Writing pictures: one writer, a thumbnail index, an off-thread encoder

[pictures.ts](../../src/media/pictures.ts) is the one picture writer:

```ts
storePicture({
  sourceKey,      // the poster key, or an image's own blob key
  bytes?,         // the 1280 picture (or the image itself): written unless alreadyStored, primed either way
  alreadyStored?, // the bytes are in the blob store under sourceKey already (a prompt image read back to warm it)
  thumb?,         // the 480 px thumbnail the caller already made (the probe's)
  replace?,       // the key held other bytes before: re-prime both keys and forget every result derived from the old ones
})
```

What it does, in order: write the bytes once; prime the source's object URL (the first viewer reads nothing); then either store, prime and **index** the thumbnail the caller handed over, or — when the index does not have it — declare a `makeThumb` need at priority `near` under the owner `picture-write(<sourceKey>)`, released the moment the result lands. With `replace` it first invalidates `makeThumb(<sourceKey>)` (an encode of the old bytes is aborted before it can write a stale thumbnail) and drops the old thumbnail from the index, then invalidates every picture and graded result of that source after the new thumbnail is stored. `primePosterUrl(` appears only in this file plus a short whitelist of clip-byte writers (a generated clip, a downloaded clip, the Library's copy of a session clip, a clip warmed back from storage), and the `thumb:` prefix is spelled only in [pictureKeys.ts](../../src/kernel/media/pictureKeys.ts); `tests/pictureWriters.characterization.test.ts` pins both. The writers on it: the ingest probe, generation (an image's own bytes and a clip's proven poster), the Flow download, the screenshot, the poster repair, the Library (its probes, and an image filed from the canvas) and the Prompts example images.

The **thumb index** ([thumbIndex.ts](../../src/media/thumbs/thumbIndex.ts)) is one in-memory `Set` of every `thumb:` key, loaded once per session with ONE key-only `listKeys("thumb:")`. It answers "does this card's thumbnail exist?" with no IndexedDB read. A storage adapter that cannot list makes the index *not authoritative*: the jobs then ask the store themselves.

The **encoder** ([encodeThumb.ts](../../src/media/thumbs/encodeThumb.ts) + [thumb.worker.ts](../../src/media/thumbs/thumb.worker.ts)) is a pool of two Vite module workers (`THUMB_WORKERS` = the encode lane's limit). In the worker, `createImageBitmap` decodes, a second `createImageBitmap` resizes with `resizeQuality: "high"`, and `OffscreenCanvas.convertToBlob` encodes WebP (JPEG when the encoder answers with anything else). Decode, resize and encode all run off the main thread. An idle pool is let go after 30 s (`THUMB_WORKER_IDLE_MS`). A worker without `OffscreenCanvas`, or one that fails to load, breaks the pool for the session and every encode goes to the main-thread fallback (the probe's halving chain plus `canvas.toBlob`). Both paths honour the `AbortSignal` before the encode.

### The media scheduler: one queue for all derived media

[scheduler.ts](../../src/kernel/media/scheduler.ts) is a pure kernel module; [mediaWiring.ts](../../src/media/mediaWiring.ts) builds the one app instance, `mediaScheduler`, from it.

```text
 who declares                              the queue (lanes and limits)                  results
 ────────────                              ────────────────────────────                  ───────
 usePicture (a card, a tile)  ──┐          io      6   picture, peaks               ┐
 usePeaks (a waveform)        ──┤          encode  2   makeThumb                    │   ONE rAF flush per frame
 storePicture (a write)       ──┼─ declare encode..                                 ├─► peek(key) · subscribe(key)
 the back-fill ("backfill")   ──┤ (owner,  gpu     1   graded                       │   (React commits at most once
 the poster sweep             ──┤  jobs,   decode  1   posterRepair, peaksDecode,   │    per frame for a screen of cards)
 generation (gen:<nodeId>)    ──┘  prio)               peaksBytes                   │
                                           worker  1   peaksWorker                  ┘

 order:  the lowest priority number first (interactive 0 · visible 1 · near 2 · background 3);
         FIFO inside one priority; a job's priority is the minimum over all its owners
 busy:   useApp.interacting || isGestureActive() || clocks.transport playing
         → a holdWhileBusy job is not STARTED (io at priority ≤ visible always runs); a background job is always held
 idle:   background jobs start only inside requestIdleCallback (timeout 2 s)
```

The rules, each with its reason in the Decisions table:

- **Declare, never fetch.** A component calls `declare(owner, jobs, priority)`; the call REPLACES everything that owner needs. A job no owner needs any more is dropped (queued) or aborted (running: its `AbortSignal` fires; it keeps its lane slot until it really stops, and its late result is ignored). `reprioritize(owner, p)` moves an owner without re-declaring; `release(owner)` lets go.
- **One key = one job = one result.** Two owners declaring the same key share one job. A result — success or failure (its `code`) — is kept for the session, so declaring a key that has one starts nothing and an undecodable picture never retries in a loop. `invalidate(prefix)` forgets results (a replaced picture) and the current owners re-run them; a running job for the key restarts.
- **Busy holds.** While busy, held work waits; `watchBusy` reports the end of a busy spell (`interacting` turning false, the transport clock's `pause` / `ended`), and the scheduler re-checks `isBusy()` itself. It listens only while it holds a job.
- **One flush per frame.** Completions wait in a pending list; one `requestAnimationFrame` callback moves them into the results and calls the per-key listeners. No frame is requested while nothing has completed: with nothing declared, the scheduler asks for no frame and no idle slice at all.
- **Dependent jobs.** A job can `ctx.need(spec)` another (a thumbnail picture needs `makeThumb` first). The child is declared under a synthetic owner of its parent, so releasing the parent cancels the child.
- **Parked jobs.** A job whose kind has no handler yet waits as *parked* and starts when its handler registers.
- **Instruments.** A job of 4 ms or more is a `media.<kind>` span in the HUD's "slowest 10 s" row; every job created counts `mediaQueued`; `stats().scheduler` reports queued / running per lane, parked, done, failed, cancelled and flushes; the HUD's counters row ends with `media q` = waiting / running, `0/0` while idle (the tooltip has the per-lane numbers).

`schedulerDeps(env)` builds the scheduler's dependencies from an injected environment (pure, tested with fakes): `requestAnimationFrame` (a 16 ms timer where it is missing), `requestIdleCallback` with a 2 s timeout (a 32 ms timer where it is missing, as in WKWebView or Node), the busy signal and the perf hooks.

### The jobs

`armMediaJobs()` registers these handlers on the one scheduler (the app shell calls it once; a second call returns the same disposer):

| Kind | Lane | Held while busy | Key | What it does |
| --- | --- | --- | --- | --- |
| `picture` | io | no | `picture.<tier>(<src>)` | A stored tier's object URL, or null when the bytes are gone. Thumb tier: the reads of one scheduler pump go to the store as ONE `urlCache.getMany` (at most 32 keys); a thumbnail the index lacks needs `makeThumb` first. Poster tier: `urlCache.get(sourceKey)`. |
| `makeThumb` | encode | yes | `makeThumb(<src>)` | Reads the source picture, encodes the 480 px thumbnail off the main thread, stores it through `storeThumb` (write + prime + index). Returns at once when the index already has it. A missing source fails `MISSING`, an undecodable one `UNDECODABLE`. |
| `graded` | gpu | yes | `graded(<src>)(<tier>:<adjustHash>)` | The tier picture (`ctx.need(picture)`) rendered through the card's grade at the tier's edge (`GRADE_EDGE`: 480 / 1280), one render per frame, kept in the in-memory LRU under the job key (I16). |
| `posterRepair` | decode | yes | `posterRepair(<posterKey>)` | Makes a video's poster key showable again (below). A failure is kept as `UNREPAIRABLE`. |
| `filePicture` | decode | yes | `filePicture(<canonical path>)` | Gives a take that is a FILE on disk (an imported kit's) its picture: decodes `toMediaSrc(path)` with `probeAndPoster` and writes `filepic:<hash of the canonical path>` through `storePicture` (with the probe's thumbnail). Skips a picture already stored. A failure is remembered for the session and logged once at debug level; without file access (Node, the plain browser) it answers `UNAVAILABLE` and the colour box stays. Declared at background priority by the Storyboard's `TakeThumb`, only for a take someone can see. |
| `peaks` | io | yes (but io at ≤ visible runs) | `peaks(<id>)`, `peaks.decode(<id>)`, `peaks.bytes(<id>)` | A clip's waveform: memory, the stored record, else one of three makers (below), else `DEFERRED`. |
| `peaksWorker` | worker | yes | `peaksWorker(<id>)` | The Python worker streams the audio of a disk file. |
| `peaksDecode` / `peaksBytes` | decode | yes | `peaksDecode(<id>)` / `peaksBytes(<id>)` | The whole file decoded in the page (only when allowed) / the bytes already in hand decoded. |

The job keys wrap the source key and close it with `)`, because `invalidate` works by prefix: without the closing parenthesis, invalidating `poster:a` would also hit `poster:ab`. Keys are never split.

Two listeners keep the scheduler's answers honest. A URL the cache replaced (`media.urlReplaced`, which revoked the old URL) invalidates the results built on it (`staleOnUrlReplaced`: a poster key → its poster-tier picture and every graded result; a `thumb:` key → its source's thumb-tier picture and every graded result). A graded URL the LRU evicted (`onGradedEvicted`) invalidates that job key. Either way the scheduler never hands out a revoked URL.

The **back-fill** ([backfill.ts](../../src/media/jobs/backfill.ts)) makes thumbnails for cards that have none (a canvas whose thumbnails were never made, a writer that did not hand one over). On `canvas.opened` and on `studio.poolChanged` (an ingest or a generation settled) it waits for an idle slice, then declares `makeThumb` at `background` priority under the owner `backfill` for every media card whose thumbnail the index lacks — one job per shared source, the cards in view first (top to bottom), then the rest by distance from the view. The scheduler runs one priority FIFO, so the declare order IS the work order. A second open of a canvas whose thumbnails all exist declares nothing. While a canvas's thumbnails are being made for the first time, the visible cards show their average colour.

### The card media layer

The node shell ([chapter 06](06-the-canvas.md)) draws every card's media through [src/media/card/](../../src/media/card/). A node component never writes `<img>`, `<video>`, a URL hook or a waveform read; `tests/cardMedia.characterization.test.ts` greps the card folders.

**`cardMediaOf(node)`** ([cardMediaOf.ts](../../src/media/card/cardMediaOf.ts)) is the one description of what a card shows, decided from the node's own data and its node type's manifest field `ui.media`:

```ts
ui.media = { picture: "poster" | "self" | "deck" | "none", hover: "video" | "none",
             wave?, fit?: "cover" | "contain", grade?, sourceFallback? }
//  asset: poster / video / grade        genImage: self / none / grade      genVideo: poster / video / grade
//  py.transcript: poster / video, contain    py.audio: none / none, wave, sourceFallback    seq.sequence: deck / none
```

It answers `kind` (from `mediaTypeOf`), `pictureKey` (`pictureSourceKey`: the poster key; an image's own blob key for `self` or an image), `clip` (a ready video's handle), `sound` (a ready audio card's handle), `durationSec`, `trim`, `avgColor` (else `CARD_FALLBACK_COLOR`), `aspect`, `adjust` (the stored grade only when it changes pixels), `ready` (`isMediaSettled`), `hover` (`none` for a stacked card or a card with no clip), `wave`, `fit` and `repair` (a video with both clip bytes and a poster key). A sound card draws its waveform and never a picture, whatever the manifest says, because one `asset` manifest serves video, image and sound. A manifest without `ui.media` (an installed apiVersion-1 plugin) falls back to the media its out port carries. The result is memoised per data object, type and manifest, so a re-render with the same data gets the same object. `withSourceFallback` lets an Audio card that carries no bytes of its own draw its source card's (`facts.source`), with no graph scan.

**`CardPicture`** ([CardPicture.tsx](../../src/media/card/CardPicture.tsx)) is ONE persistent `<img>` over the card's average colour:

- the tier comes from `pictureTier` (the box's long edge, the settled zoom when `zoomAware`, the device pixels);
- the picture is a scheduler need (`usePicture`) at the card's priority; an effective grade asks for the graded job too, and the plain picture shows until the graded one lands;
- the `<img>` is never `loading="lazy"` (culling decides what mounts) and never unmounts. A new src is swapped in only after `decode()` of that src resolved (`createSwap` in [swap.ts](../../src/media/card/swap.ts)): a stale decode is ignored, a failed decode keeps the previous picture and reports the failure;
- the colour tier HIDES the same element and keeps the last stored tier (`readTier`), so zooming back in re-uses the decoded picture;
- a remounted picture starts on a URL that decoded earlier this session (`wasDecoded`, the newest 1024), so a card body that remounts (a still ↔ live swap) never paints an empty frame;
- a picture that cannot be shown (missing bytes, an undecodable file, an `<img>` error) keeps the colour, and for a video with clip bytes declares a `posterRepair` need; `onMissing` lets a surface react to bytes that are gone (the Library makes the poster again).

`CardPictureView` is the markup (`.card-pic[data-tier][data-fit]` + the `<img>`); `CardPictureImg` is the same picture as one bare `<img>` (a sequence card's fanned deck, where the still card's element budget counts every element).

**`CardMedia`** ([CardMedia.tsx](../../src/media/card/CardMedia.tsx)) is the whole layer: the picture (or `CardWave` for sound), the hover video above it, and the card's badges as children above both. Its root carries `data-kind` (video / image / audio), so CSS, the smoke test and the bench tell kinds apart without a node type. The hover video:

- starts after the **hover intent** ([hoverIntent.ts](../../src/media/card/hoverIntent.ts), one app instance `cardHover()` in [cardHover.ts](../../src/media/card/cardHover.ts)): 150 ms over the card (`HOVER_INTENT_MS`), started by a REAL pointer move (the coordinates changed — a card sliding under a still pointer during a wheel pan is not a move) made after the last canvas wheel (`lastWheelAt`), not busy when the timer fires, and never the first move after a gesture. Any gesture ends the hovered card at once. The intent writes the one app hover slot (`useApp.setHover`), so at most one card plays;
- resolves its clip URL only while live (`useMediaUrl(live ? clip : null)` — the only place a card may resolve a clip);
- mounts `<video class="card-live" poster={the shown picture} muted loop playsInline autoPlay>` OVER the picture at opacity 0, and sets `data-shown` on the first `requestVideoFrameCallback` (the `playing` event where rVFC is missing), which fades it in over 80 ms. The picture underneath never unmounts;
- reports its decoder slot (`canvas.hover` by default) and drives `clocks.hover` with its owner as the source id, through `attachPlaybackLoop` (the transcript card's lit word follows it).

**`CardWave`** ([CardWave.tsx](../../src/media/card/CardWave.tsx)) draws a sound card's persisted waveform (`usePeaks`, always `allowInPageDecode: false`) with `drawWave`, or a dotted centre line while there is none. Its played part lights while the Inspector plays THIS card: it subscribes to `clocks.inspector` and redraws at most once per animation frame, only while the clock names its card.

**The hooks** ([usePicture.ts](../../src/media/card/usePicture.ts)): `useNeeds(owner, specs, keysKey, priority)` declares on a key change, reprioritises on a priority change (never a re-declare, which would abort a running job) and releases on unmount. `usePicture(sourceKey, { tier, owner, priority, adjust })` answers `{ url, state: "pending" | "ready" | "missing" | "failed" }`; before the first result it uses a URL the cache already holds (`urlCache.peek`), so a remount never flashes. `usePeaks(handle, { owner, allowInPageDecode, … })` answers the peaks or null. `peekPictureUrl` is a synchronous peek for a drag ghost.

**Priority** ([cardPriority.ts](../../src/media/card/cardPriority.ts)): `useCardPriority(nodeId)` = `interactive` when the card is selected or hovered, else its visibility class from [cardVisibility.ts](../../src/canvas/cardVisibility.ts): `visible` (inside the settled view), `near` (within one view-size of it), `background`. The classes are recomputed when the view settles, a drag ends or the card ids change; the priority reads the graph index's per-id facts ([chapter 05](05-state-controller-and-storage.md)), never the whole graph.

### Life of a card picture

```text
1. MOUNT     the node shell mounts a card that came into view → CardMedia(source = cardMediaOf(node), cssLongEdge = 272)
2. TIER      pictureTier({ cssLongEdge: 272, zoom: settled 1, pixelScale: 1 }) → 272 px ≤ 720 → "thumb"
3. NEED      usePicture → mediaScheduler.declare(owner = nodeId, [picture.thumb(poster:h:abc)], visible)
4. JOB       picture (io): the index has thumb:poster:h:abc → joins the pump's ONE getMany → an object URL
             (index lacks it → ctx.need(makeThumb): held while busy; a worker encodes the 480 px WebP;
              storeThumb writes, primes, indexes → the URL)
5. FLUSH     the frame's ONE rAF flush hands every finished result to its card → one React commit
6. SWAP      new Image().decode() of the URL resolves → only now does <img src> change (the colour shows until then)
7. ZOOM IN   the user zooms to 3× and lets go → settled zoom 3 → 816 px > 720 → "poster"
             → declare picture.poster(poster:h:abc) → decoded → swapped; the thumbnail stays on screen meanwhile
8. ZOOM OUT  the user zooms to 0.2 and lets go → "color": the <img> is hidden but kept; the canvas goes lod-low
9. SCROLL    the card leaves the view → culled → unmount → release(owner): a queued job is dropped, a running one aborted
```

And a hover:

```text
pointer enters the card (a real move, after the last wheel)
  → cardHover().enter → 150 ms dwell, not busy → useApp.setHover({ nodeId })
  → CardMedia: live = clip + hovered + tier ≠ color → useMediaUrl(clip) resolves the URL now (and only now)
  → useVideoSlot("canvas.hover", true) → <video class="card-live" poster={shown picture}> at opacity 0
  → first requestVideoFrameCallback → data-shown → an 80 ms fade over the kept picture (0 blank frames)
  → clocks.hover.drive("card:canvas.hover", nodeId) → the transcript card's lit word follows the clip
pointer leaves, or a gesture starts → the hover slot clears → the <video> unmounts; the picture was never removed
```

### Surfaces off the canvas

The Studio's timeline clip tiles (`usePicture` at the thumbnail tier on `clipPictureKey(clip)`), its Media pane (`CardMedia` per pool card, `useCardPicture` per subproject entry, `CardWave` per audio tile), the sequence card's Add videos popup (`CardPicture` on `cardMediaOf`), the Library grid (`CardMedia` at the tile's own tier), the Documents clip card (`CardMedia`), the Prompts tiles (`CardPictureImg` on the example image's key) and the Storyboard's take thumbnails (`CardPicture` on `cardMediaFrom`, stills only: the tab plays a take in its one player) all draw through the same layer. They differ from a canvas card in four ways:

- `zoomAware={false}`: the zoom is 1, so the tier depends only on the tile's size;
- an explicit `priority` (the Library takes `visible` / `near` from its scroll window);
- a scheduler owner of their own, `<surface>:<id>:<useId()>` — never a bare node id, because the canvas stays mounted behind every tab and one owner's `declare` replaces another's;
- a CONTROLLED `hovered` from the surface, and their own video slot (`studio.hover`, `library.hover`, `docs.card`); the app hover slot and the hover intent belong to the canvas.

An entry that is not a canvas node (a pool entry, a Library item, a Documents clip) is described by **`cardMediaFrom(facts)`**: an image shows its poster or its STORED bytes, never the original file; a repair is offered only for a blob-backed video. `usePosterUrl` (the plain poster hook) is called by no card; a grep test allows it only in the players. Plugins reach the layer through `ctx.media.usePicture` / `ctx.media.usePeaks` (the host prefixes the owner with the plugin id; a bare host answers pending / null) and `BCV.CardPicture` / `CardMedia` / `CardWave` / `cardMediaOf` / `cardMediaFrom`.

### Posters that always exist

- **Proving a generated clip's poster** ([ensurePoster.ts](../../src/media/ensurePoster.ts)). A provider's thumbnail is best-effort: it can be empty or undecodable. `proveVideoPoster(poster, clipUrl)` decodes the provider's bytes with `createImageBitmap`; when that fails it runs the same `probeAndPoster` a dropped file gets on the clip's first frame; only then is the poster stored through `storePicture`. The result says where the picture came from (`"provider" | "decoded" | "empty"` — `empty` only headless).
- **The sweep, keys only** ([repairPoster.ts](../../src/media/repairPoster.ts)). `armPosterRepair()` (the app shell, once) arms `createPosterSweep` on `canvas.opened`. In an idle slice it collects the open canvas's ready video cards (`isMediaReady` + `mediaTypeOf` = video, never a type literal), visible ones first. It lists every poster key once per session (`listPosterKeys()`), confirms a key the listing lacks with `hasKeys` (a key written after the listing), and never reads a poster's bytes. A poster key is checked once per session (the *verified* set), so a healthy open or a switch back reads nothing. A key still missing becomes ONE background `posterRepair` need per poster key, carrying `missing: true` and the swept canvas id. The sweep's declarations accumulate under one owner (`posterRepair.sweep`), so a canvas switch never drops the previous canvas's pending repairs.
- **The drawn failure.** A `CardPicture` that cannot show its picture declares the same job at `near`.
- **The repair** (`repairVideoPoster`, the job's body) is keyed by the POSTER key (an attempted set and an in-flight map), so every card of one poster shares one repair. From the drawn-failure door it first reads the stored poster: one that decodes is kept, and only its derived pictures are remade (`storePicture({ bytes: stored, alreadyStored: true, replace: true })`) — a revoked URL or a bad thumbnail never overwrites a good poster. Otherwise it decodes the clip's first frame and writes it through `storePicture({ bytes, thumb, replace: true })`, then patches `avgColor` and size on every card of that canvas that shows the poster key, through the background patch queue (no undo step; a switched canvas gets it in its stored document).

### The URL cache and its hooks

[urlCache.ts](../../src/kernel/media/urlCache.ts) holds ONE object URL per blob-store key per session, shared by every tab:

- `get(key)` answers from the map (a *hit*), from the *missing* set (a key whose bytes were absent is remembered so a tab switch never re-reads it — also a hit), or reads the blob store once (a *miss*) with concurrent reads sharing one in-flight promise. An unwired cache throws a message that names the fix (`import src/media/mediaWiring.ts`).
- `getMany(keys)` is `get` for a batch: hits, known-missing keys and reads in flight are answered and counted exactly as `get` answers them, and the keys the cache does not know yet are read in ONE store read through the injected `readMany` (`getStorage().getMany`: one readonly transaction; a backend without it reads key by key). This is what the `picture` job's batches use.
- A finished read never overwrites a URL that a `prime` registered while it ran: the fresher bytes win.
- `peek(key)` is the synchronous look; `has(key)`.
- `prime(key, blob, replace?)` registers a URL for bytes the caller already holds — no store read. With `replace` it revokes the URL it orphans, clears any in-flight read and emits `media.urlReplaced { key }` so mounted consumers re-resolve and the scheduler forgets results built on the old URL.
- `registerForeign(scope, url, bytes)` / `releaseForeign(scope, url)` count URLs minted elsewhere; release revokes.
- `stats()` = `{ urls, blobBytesEstimate, foreignUrls, hits, misses }`; `media.urlMinted { key, bytes }` fires on the first mint of a key.

**URLs are never revoked on purpose.** A picture is shown again every time a card remounts (culling, a pile, a tab), and each time it needs a stable `src`; revoking on unmount would cost a storage re-read plus a new URL every time. The trade is a few megabytes for zero re-reads. The exceptions that revoke are `prime(replace)` and the owners of bounded scratch caches. The foreign minters in the code: `platform.drop` (a browser-mode drop's session URL), `library.browserFile` (a browser-mode Library file), `library.screenshot` (the Library preview's one offscreen scratch `<video>`) and `grade-thumb` (graded pictures).

Two hooks wrap the cache for React. `useMediaUrl(handle)` ([useMediaUrl.ts](../../src/media/useMediaUrl.ts)) resolves a whole handle; the handle's identity is its `handleId`, so a new object with the same id does not re-run the effect; a failed read resolves to `null`. It is what `MediaView` uses for the real bytes, what `CardMedia` uses for a live hover clip, and what the SDK exposes as `ctx.media.useUrl` / `BCV.useMediaUrl`. `usePosterUrl(key)` ([posterUrls.ts](../../src/media/posterUrls.ts)) is the same contract for one key, kept for a player surface; no card calls it.

### Video slots: decoders are the scarce resource

[videoSlots.ts](../../src/kernel/media/videoSlots.ts) is pure bookkeeping: `acquireVideoSlot(surface)` returns an idempotent release; `videoSlotStats()` = `{ active, peak, bySurface }`. Nothing here refuses a slot — the count is the instrument (`activeVideoSlots` / `peakVideoSlots` on the Media card), and the rule it measures is:

> one hover `<video>` per surface, one fullscreen, one preview, two probe queues.

Every mounted `<video>` or `<audio>` reports through `useVideoSlot(surface, active)` ([useVideoSlot.ts](../../src/media/useVideoSlot.ts)) or `acquireVideoSlot` directly. The live surfaces are `canvas.hover` (`CardMedia` on the canvas: the media card, the generated video, the transcript card), `canvas.inspector`, `canvas.fullscreen`, `library.preview`, `library.hover`, `docs.card`, `studio.hover` and `storyboard.player` (the Storyboard's one player); the offscreen creators are `probe`, `export` (the Library exporter), `library.screenshot`, `studio.capture` (a freeze frame), `studio.export` and `studio.preview`. `tests/mediaPlane.test.ts` reads the sources and fails when one of these sites stops reporting.

The **one-decoder rule (I17)** says one decoder app-wide while previewing — and names its exceptions:

- A card's hover preview may briefly be a *second* decoder. The Inspector's `MediaView` does not yield to it, because unmounting the preview would restart the clip every time the mouse crossed a card.
- The Studio's timeline preview may hold **two** decoders during a transition (the outgoing and the incoming clip — a crossfade needs both frames) and pre-makes the clips of the next two seconds, at most eight elements live (`LOOKAHEAD_SEC`, `MAX_SLOTS` in `Preview.tsx`). Only the Preview that holds the newest transport lease drives the transport; every other mounted Preview is a still ([chapter 11](11-the-studio.md)).

### MediaView: the one preview box

[MediaView.tsx](../../src/media/MediaView.tsx) is the preview for the Inspector (`surface="canvas.inspector"`), the fullscreen viewer's node form, the Library's preview pane (`surface="library.preview"`) and the Storyboard's player (`surface="storyboard.player"`, a take seen as a node). It takes a node-like `{ id, type, data }` and decides the kind with `mediaTypeOf` (from the node type's manifest — never a type check). Sound goes to `AudioView`; an image or video goes on:

- The URL comes from `useMediaUrl(handleOf(data))`; the poster is a scheduler need like every card picture (`usePicture` at the `poster` tier, priority `interactive`).
- `showVideo = kind === "video" && url && !yieldSlot`; the slot is held exactly while `showVideo` (`useVideoSlot(surface, showVideo)`). A yielding box shows the poster `<img>` instead — the Inspector yields to the fullscreen viewer and to a hidden canvas tab (`yieldSlot={fullscreen || !onCanvas}`: the canvas stays mounted under every tab, so without this the hidden preview would keep decoding and driving the Inspector clock behind another tab); the Library pane yields to the fullscreen viewer (`yieldSlot={fsOpen}`).
- The `<video>` is keyed by URL, muted by default, plays inline, `crossOrigin` per `crossOriginFor(url)`, and registers itself in [previewVideos.ts](../../src/media/previewVideos.ts) so `media.screenshot` can find "the frame the user is looking at" (the newest registration wins).
- **Playback** is `attachPlaybackLoop` (below): paced by the video's own frames, only between play and pause, the trim wrap inside. A box with `clock="inspector"` (the Inspector, the Library pane) drives `clocks.inspector` and moves its video on the clock's `seekRequest`; a box without a clock (the fullscreen viewer) loops the same way and publishes nothing. `autoPlay` comes from the `kernel.inspectorPlayback` setting in the Inspector (`inspectorAutoPlay`). Playback pauses while the document is hidden (`pauseWhileHidden`).
- Speed and the window apply at once (`playbackRate = speed`; a playhead outside the window jumps to In). The window and the loop flag are read through refs, so sixty window changes a second during a drag do not rebuild the loop.
- On `loadedmetadata` an unprobed clip's real length is stamped as `data.mediaDurationSec` through the background patch queue (`queueNodePatch`, one commit per frame, never an undo step) when `stampDuration` is set (`durationSec` keeps meaning "requested" — a re-run reads it); `onDuration` reports it to owners whose node is not in the canvas store (the Library pane).
- The box is a fixed-aspect area (`width / height`, else 9:16 for video, 3:4 for an image) on a neutral ground with `object-fit: contain`, no radius, no bezel. While the grade overlay paints, the browser's own control bar is off (it is painted *inside* the `<video>`, under the opaque canvas — invisible but clickable): a click on the picture toggles play; the bar returns the moment the grade is off.

The fullscreen viewer ([Fullscreen.tsx](../../src/media/Fullscreen.tsx)) has two forms sharing one overlay: the **node form** (`media.fullscreen { nodeId }` — `MediaView` again, so trim, speed and grade apply; plain Left / Right step through the batch's siblings by `fullscreenNav.ts`, else through every displayable node; Esc, a double-click, the backdrop or the toggle key Shift+F close it) and the **src form** (the Studio's sequence player hands a plain `src` with `loop` / `onEnded`; images wheel-zoom 1–6× toward the cursor, drag to pan, double-click to reset). Both forms are modal key surfaces ([chapter 16](16-shortcuts-tests-and-styling.md)).

`media.screenshot { nodeId }` ([screenshot.ts](../../src/media/screenshot.ts), key Shift+S = `editor.screenshot`) takes the frame of the **mounted** preview at the clip's native size (PNG), stores it through `storePicture` as `shot:<id>` (its thumbnail made off the main thread), and places a new image card right of the clip through `placeAssetBeside` — one undo step. Without a mounted preview it is `NOT_READY`; it never guesses a time.

### The play clocks: a playhead is a signal, not state

[playClock.ts](../../src/kernel/media/playClock.ts) is a pure kernel module: no DOM, no React, no zustand.

```text
 clocks.inspector   the source seconds of the node the Inspector's (or the Library pane's) MediaView / AudioView shows
 clocks.transport   the timeline seconds of the Studio document being edited (driven by the Studio's Preview — chapter 11)
 clocks.hover       the source seconds of the hovered card's inline video

 drive(driverId, sourceId) → a ClockDriver        the NEWEST driver wins; the old one reads active === false
   driver.publish(t)        per frame: one field write + the subscribe() listeners (a no-op once inactive)
   driver.play / pause / ended / seeked(t, by) / setRate(r) / release()
 clock.get()                  the ONE mutable ClockFrame { t, playing, rate, sourceId, seq } — read it, never keep it
 clock.subscribe(cb)          every publish — imperative drawers only
 clock.subscribeEvery(s, cb)  only when floor(t / s), playing or sourceId changes — the most a React component may take
 clock.on(cb)                 discrete events: play · pause · ended · rate · seek · seekRequest
 clock.requestSeek(t, by)     emits seekRequest; only the active driver acts on it — it never moves t itself
 mapClock(clock, f)           a read-only view in other units (the strip draws the Inspector's time in timeline seconds)
```

Driving with a different source resets `t` to 0; taking the clock from a playing driver emits `pause` for the old source; `release()` clears the source and stops. A listener's error is rethrown on a microtask, so one broken listener never starves the rest and the error still reaches the Terminal.

**The one loop** over a playing element is `attachPlaybackLoop(el, { raf, caf, window, loop, driver })` ([playbackLoop.ts](../../src/media/playbackLoop.ts)). It ticks ONLY between the element's `play` and its `pause` / `ended`, paced by `requestVideoFrameCallback` when the element has it (the video's own frame rate), else `requestAnimationFrame`. Per tick: the trim wrap (loop → back to In, else pause) and ONE `driver.publish(t)`. A paused element requests no frame at all; a driver that lost the clock pauses its element. Its own trim wrap is published but never announced as a seek (a user seek is `driver.seeked`), so a looping clip never commits anything once per loop. A window that runs to the media's own end cannot wrap on a tick (rVFC fires per presented frame, and the last frame sits one frame before the end), so when looping the `pause` the browser fires at the end is swallowed and `ended` jumps back to In and plays on. A refused `play()` tells the clock it paused. `pauseWhileHidden(el, document)` pauses a playing element while the document is hidden and resumes only what it paused.

**React readers** ([useClock.ts](../../src/media/useClock.ts)): `useClockEvery(clock, 0.25)` re-renders at most four times a second (its snapshot keeps its identity inside a bucket); `useClockDom(clock, ref, write)` writes the DOM or a canvas directly, with no React render. The Library pane's readout and its trim range's playhead marker, the AudioView readout and lit waveform, CardWave's lit part and the transcript card's lit word are all imperative.

**The canvas strip** syncs to the Inspector by events ([inspectorSync.ts](../../src/plugins/studio/inspectorSync.ts)): the Inspector's `pause`, `seek` and `ended` each commit the strip's transport once (`followInspector`); the strip's playhead line reads a `mapClock` view (`stripLineClock`); a ruler click or a key seek asks the Inspector to seek (`askInspectorSeek`), and does nothing when the Inspector already stands there (within `SYNC_EPS` = 0.03 s) — so the Inspector's own commit coming back stops there, with no echo flag. The **transport** clock belongs to the Studio ([chapter 11](11-the-studio.md)): `transport.playheadSec` is the committed playhead, `livePlayhead()` is "the playhead now", and the Preview drives the clock through a lease. The media scheduler counts the transport playing as busy, so heavy media jobs wait while a timeline plays.

The Inspector's playback choice is the kernel setting `inspectorPlayback` ([inspectorPlayback.ts](../../src/media/inspectorPlayback.ts), Settings → Interface, written only through `settings.set`): `play` (the default — selecting a video plays it and loops it; a sound card waits for its play button) or `still` (the poster until a click). Either way the playback costs no per-frame React render and no store write.

### AudioView: sound has its own stage

[AudioView.tsx](../../src/media/AudioView.tsx) is what `MediaView` renders for a card whose media is sound (an Audio card, an audio asset): a dark stage with the clip's waveform drawn large by `drawWave` (mirrored bars, the played part lit in the accent colour, the part outside the trim dimmed), a time readout, a play / pause button, and a click-to-seek on the stage. The waveform is a `peaks` need that MAY decode the file in the page (`allowInPageDecode: true`, priority `interactive`) — the Inspector is where a clip is opened, and the answer is stored. The `<audio>` element underneath is a decoder like a `<video>`: it reports the same slot, loops inside the trim window at the card's speed, volume and mute, and plays through `attachPlaybackLoop` (rAF-paced). With `clock="inspector"` it drives the Inspector clock like a video does, so the strip and the sound cards' lit waveform follow it; without one (the fullscreen viewer) it drives a private clock for its own drawing. `playing` is React state set only by the play / pause / ended events; the readout and the lit waveform are drawn from the clock by `useClockDom`. `drawWave` is exported and shared by `CardWave`, so the stage and every sound card draw the same bars.

### Waveform peaks: persisted, never decoded because a card mounted

A waveform is a `peaks` need ([peaksJob.ts](../../src/media/jobs/peaksJob.ts)):

```text
usePeaks(handle, { owner, allowInPageDecode })            key: peaks(<handleId>)  or  peaks.decode(<handleId>)
                                                           (generation: peaks.bytes(<handleId>) with the bytes in hand)
peaks job (lane io)
  1. the session memory          media with no persistent identity (a session URL, a file that cannot be stat'ed)
  2. the record peaks:<mediaKey> peaksKeyOf: a blob clip by its key; a disk file by path + size + mtime (a stat in the job)
                                   640 floats → the answer · 0 bytes → "over the in-page cap" (the worker may still try)
  3. a maker (each held while busy; each WRITES the record it made):
       peaksWorker (lane worker)  a disk file + the Python worker running: its `peaks` kind streams the audio
                                  (PyAV, mono at 2 kHz, max-abs per bucket; its LIGHT lane, never behind a transcription)
       peaksBytes  (lane decode)  the bytes already in hand (a clip just generated)
       peaksDecode (lane decode)  only when allowInPageDecode: decodePeaksInPage — the whole file read and decoded once
  4. otherwise DEFERRED          the card draws its dotted "waveform when opened" line
```

The record is a Blob of type `application/x-bcv-peaks` holding `Float32Array(640)` (2.5 KB), so a relaunch reads 2.5 KB instead of decoding again. A flat line of 0.06 means "no audio" (`isFlatPeaks`, compared as a float32 because the array stores 0.06 rounded) and is a final answer; a file the page cannot read (a missing blob, a deleted file) throws with a code and is not saved, so the next need tries again. In-page decoding ([waveform.ts](../../src/media/waveform.ts): `decodePeaksInPage`, `decodePeaksFromBytes`) checks the size BEFORE any download (the blob's size, a `stat` for a disk file, else a HEAD request) against `MAX_BYTES` (400 MB) and `MAX_SECONDS` (600 s), reads a disk file with `fetch` (the asset protocol) and falls back to the fs plugin's `readFile`, decodes with an `OfflineAudioContext` and folds channel 0 into 640 max-abs buckets. Those two functions are imported by the job alone; `tests/media.peaks.test.ts` greps it.

Who may decode in the page: `AudioView` (the Inspector), the Studio timeline's `ClipWave` and the Library preview pane's on-demand waveform. Who never does: every canvas card (`CardWave`), the Studio Media pane's audio tiles — they pass `allowInPageDecode: false` and draw a dotted line until the clip has been opened once (or until the Python worker made the waveform). When a waveform becomes known, `refreshPeaksOf` forgets the failed / deferred answers of the same media's other keys (now and once more on the next frame), so a card that drew its dotted line re-reads the record. When the Python worker says hello (`worker.statusChanged` → running), `retryDeferredPeaks` asks the deferred disk files again. A generated clip's waveform is made once from the bytes in hand: genFeature declares a `peaks.bytes` need at `background` under `gen:<nodeId>` and releases it once the result lands. The HUD's `peaks` cell reads made / read this session (`peaksStats`).

### Trim and speed: parameters, not new files

[editSchema.ts](../../src/media/editSchema.ts) is the single source of truth for the ranges: `SpeedSchema` (0.1× … 8×, default 1, presets 0.5 / 1 / 2 / 4), `TrimFieldsSchema` / `TrimSchema` (`inSec`, `outSec`, at least `MIN_TRIM_SPAN` = 0.05 s apart). The values live on `node.data` (`trim`, `speed`), persist with the canvas, are undoable and copied with the node. `clipDuration` prefers the decoded `mediaDurationSec` over the requested `durationSec`; `effectiveTrim` clamps the stored window into the known duration; `isWholeClip` lets a window that covers the whole clip be stored as *no trim*; `effectiveSpeed` defaults to 1.

The gesture contract (**I19: one drag = one snapshot**) lives in [liveEdit.ts](../../src/inspector/liveEdit.ts): while a slider moves, `useLiveEdit.setLive(nodeId, { speed })` (or `trim`, `adjust`, `volume`) holds the value as a transient override that `MediaView` / `AudioView` read on top of node data — the canvas store is untouched, fifty pointer moves make zero undo entries. On release the slider dispatches `speed.set` / `trim.set` / `adjust.set` / `py.setAudioProps`, whose body snapshots **once** and only on a real change, and the override clears (`clearLive` in the handler's `finally`, so a refused commit never leaves the preview on a value the store never got). Undo therefore restores the value from *before the gesture*. The playhead is not here: it is the Inspector clock.

Speed is a section of the Inspector's Adjust tab; trimming happens on the strip under the canvas (the card's own sequence writes the card's trim through `trim.set` when its clip's edges move). Both commands are video-only (`mediaTypeOf`), `undo: "internal"`, agent-visible.

### The colour grade

**Schema first.** [schema.ts](../../src/media/grade/schema.ts) declares every parameter *once*, in the call that builds its zod field: `PARAMS` (the Basic tab — Color: temp, tint, saturation; Lightness: exposure, contrast, highlight, shadow, whites, blacks, brilliance; Effects: sharpen, clarity, particles, fade, vignette, feather — a stored grade from before the feather parses with `feather: 0`, its `.default(0)` the one default in the schema) and `HSL_PARAMS` (hue, saturation, brightness for each of the eight ranges red … magenta centred on `RANGE_HUES`). Bipolar values run −100…100, unipolar 0…100, `0` is identity everywhere; `enabled` and `hsl.enabled` are bypasses (keep the values, apply nothing); `lut` is a reserved slot with no UI. The sliders iterate `PARAMS` / `HSL_PARAMS` — a range typed into UI code is a bug and `tests/grade.tabs.test.ts` greps for one. `AdjustPatchSchema` is the strict deep-partial `adjust.set` takes (an unknown key at any level is `BAD_PARAMS`, never a silent no-op; `lut` is not patchable). `adjustOf(raw)` is what a stored grade *means*: the validated grade, or identity when absent or malformed (memoized per object, so selectors keep a stable reference). `isIdentity` asks "all values zero?", `isEffective` asks "does it change any pixel?" (the bypasses honoured), `hasSpatial` asks whether the second shader pass is needed, `adjustKey` is the canonical value string in schema order (equality decisions use it), `adjustHash` (FNV-1a over that string) is only a cache key.

**One chain, baked.** [bake.ts](../../src/media/grade/bake.ts) is pure: `gradePixel` runs exposure → white balance → contrast → tone → brilliance → saturation → HSL → fade on an sRGB pixel (an approximation the handbook states; brilliance is a per-pixel approximation of a local-contrast operator). `bakeLut(a)` samples that chain on the 33³ grid with red varying fastest — the `.cube` / ffmpeg `lut3d` order — and `lutToRgba8` quantises it for upload. [exportGraph.ts](../../src/media/grade/exportGraph.ts) is the export contract: the same LUT plus the spatial passes mapped to the nearest ffmpeg filters (`unsharp`, `vignette`, `noise`). **Preview = export by construction**: nobody re-implements the maths in a second place. [lutCache.ts](../../src/media/grade/lutCache.ts) keeps the last eight baked LUTs by hash so a value the user returns to never bakes twice.

**One renderer, leased.** [renderer.ts](../../src/media/grade/renderer.ts) creates the one `<canvas>` with the one WebGL2 context lazily (`getGradeRenderer()`, `null` where WebGL2 is missing — decided once per session). A frame is: upload the media element as a texture → the LUT pass (the 33³ RGBA8 3D texture, trilinear) → optionally the spatial pass (sharpen, clarity, vignette, particles, feather) through an intermediate framebuffer. The canvas carries an alpha channel (`alpha: true`, `premultipliedAlpha: false`): the feather writes straight alpha along two eased edge ramps, so a feathered clip in the Studio's compositor lets the layer beneath show through, and the overlay hides the media element under it while it shows a frame. The drawing buffer is capped at `MAX_EDGE` = 1920. `claim(token)` / `release(token)` is the lease; `subscribe` tells the previous owner. Context loss is refused (`preventDefault`) and everything is rebuilt on restore with the last grade re-uploaded. Foreign-origin media is requested with `crossOrigin="anonymous"`; a source WebGL cannot read fails the draw instead of throwing. `renderToImageData` renders into an offscreen framebuffer and reads pixels back — the graded-picture path, which never flashes the visible canvas.

**The overlay.** [useGradeOverlay.ts](../../src/media/grade/useGradeOverlay.ts) is how `MediaView` shows a grade: while the effective grade changes pixels, the hook claims the renderer, parks its canvas in the box's `.grade-slot` (React never reconciles inside it) over the media element with the same `object-fit: contain`, and paints every presented video frame (`requestVideoFrameCallback` where the platform has it, a paused-aware `requestAnimationFrame` loop otherwise), once per image load, and again whenever the grade's hash changes. The canvas stays **invisible until the first draw of the current source** — the WebGL front buffer survives being moved between boxes, so without this the previous node's graded frame would cover the next node's poster. During a drag, bakes are **coalesced to one per animation frame**. The hook returns `"off" | "on" | "unavailable" | "lost"`, and `MediaView` shows a notice for the last two. A yielding `MediaView` gives up the lease too (for images as well), so the fullscreen viewer's overlay is never stolen by a re-run of the Inspector's effect.

**Graded card pictures.** A card with an effective grade asks for the `graded` job beside its plain picture ([gradedJob.ts](../../src/media/jobs/gradedJob.ts)): the tier's own picture (the same `picture` job the card declared, read once) rendered through the grade at the tier's edge (`GRADE_EDGE` in [thumbs.ts](../../src/media/grade/thumbs.ts): 480 for a thumbnail, 1280 for a poster), on the gpu lane, one render per animation frame (the job waits for a frame first), never started while busy. The result is an object URL kept in an in-memory LRU of `THUMB_MAX` = 200 under the job key. Nothing touches the blob store (**I16**): the stored bytes never change. The URLs register as foreign (`grade-thumb`) so the media stats count them; eviction revokes — but never a picture a mounted card is showing: `usePicture` **pins** the graded key while the card is mounted, the LRU evicts the oldest *unpinned* entry and may exceed 200 while everything on screen is pinned. A card shows the plain picture while the render is in flight, without WebGL2, or for a foreign origin that refuses CORS. Cards read the stored grade, never the live override, so they re-render on a **commit** only. The hover `<video>` on a card stays the raw clip.

**The controls are commands (I18).** [adjust.ts](../../src/commands/defs/adjust.ts) registers `adjust.set { nodeId, patch }` (validated whole; one undo step per real change; a grade equal to the default is stored as *nothing* — the key leaves), `adjust.reset { nodeId, group? }` (`color` / `lightness` / `effects` / `hsl` with its flag kept / everything), `adjust.setEnabled { nodeId, section, enabled }`, `adjust.copy { nodeId, paths? }` (the whole grade or only the named parameters — several copies add up; session-only module state, `undo: "none"`) and `adjust.paste { nodeIds }` (one undo step for the whole paste, nodes already carrying the grade skipped). The bodies live in `src/inspector/nodeEdits.ts`. Every value control in the Basic and HSL tabs dispatches one of these on commit with the live value in `useLiveEdit.adjust` (the *whole* grade, so the renderer re-bakes from one object; the commit is the one-field patch merged over the stored base). `useGrade(nodeId)` gives a tab the grade to show: the live override, else `adjustOf(stored)`.

**The eyedropper** (`src/inspector/grade/eyedropper.ts`, used by the HSL tab) arms a one-shot click on the Inspector preview (its Escape is a modal key table, `inspector.eyedropper`), reads the *source* pixel under the click through a 2D canvas (the ungraded colour beneath the overlay — what the HSL masks classify; no second GL context), and picks the nearest range by hue distance, wrapping at 360°; a gray pixel picks nothing. The chosen range and the armed eyedropper are view state of the tab, not commands — the grade values are the commands.

**The Studio uses the same renderer.** A timeline clip carries `Clip.adjust` (the same `AdjustSchema`). The compositor's `gradedSource` in `src/plugins/studio/timeline/draw.ts` asks the leased renderer to draw the clip's element through its LUT and uses the renderer's canvas as the source; `Preview.tsx` claims the lease `studio.preview` while mounted and the export claims its own — so a clip grade is drawn by the one renderer in the preview and recorded from it in the export. A tainted source or a lost context falls back to the raw picture.

**The instruments** ([gradeStats.ts](../../src/media/grade/gradeStats.ts), on the Media card and in `system.snapshot.media`): `gradeContexts` (**must read 1**), `gradeBakeMs` (the last bake; about 4 ms plain, about 10 ms with an HSL range active), `gradeFrameMs` (a moving average of upload + passes), `gradedPosters` (the LRU's size).

### The media pool

[pool.ts](../../src/kernel/media/pool.ts) is one kernel selector everybody shares — the Studio, the canvas context menu, the Library's send guard. `readyVideoPool(nodes)` lists every card that passes `isReadyVideo`, `isReadyAudio` (`kind: "audio"`) or `isReadyImage`, as `{ nodeId, nodeType, name, handle, meta }`; `handleOf(data)` resolves `blobKey` → blob, an ephemeral path → session URL, else a file. `meta.kind` says `video` / `audio` / `image`; `tags` and `categories` ride the meta so the Studio's Media search finds them. Piled cards are included — a pile is a layout fact, not a media fact. `poolIds` is the identity for change detection: the graph index ([canvasIndex.ts](../../src/state/canvasIndex.ts)) emits `studio.poolChanged { canvasId, nodeIds }` (ids only, throttled 100 ms per canvas, announced on every canvas switch) whenever that sorted id list changes, and the Studio re-reads `ctx.media.pool()` on it. **A plugin never emits that event.**

### Sound is media

`mediaTypeOf(node)` ([inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts)) reads the node type's manifest and returns the resolved type of the first non-system out port: `"image" | "video" | "audio" | null`. So an Audio card is media because its out port says `audio` — no plugin literal anywhere in core. `dataTypes: ["media"]` on an Inspector section means image or video, never audio: the grade must never apply to sound, which gets its own sections and its own preview. The Audio card (the python-models plugin's `py.audio`) **mirrors** its source video's media fields (`mirrorMedia`: path, blobKey, ephemeral, posterKey, width, height, durationSec, mediaDurationSec, avgColor — a reference, never a copy) and says `kind: "audio"`; with a handle and no `needsProbe` it is ready by the facts, which is all `isReadyAudio` asks. The Library scans `AUDIO_EXTS` (mp3, wav, m4a, aac, ogg, flac, opus, wma, aiff) as `mediaKind: "audio"` and places them as asset cards with `kind: "audio"`, drawn by `CardWave`. The transcriber's input is the union `sound` = audio | video.

### The seven golden rules and their instruments

1. **Bytes are written once** (the blob store or disk); everything else passes keys and handles. *Instrument:* `blobBytesEstimate`; Send-to-Library passes `mediaBlobKey` / `posterKey` references.
2. **One object URL per key per session** — every tab shares it. *Instrument:* `urls` and `media.urlMinted` (once per key).
3. **Disk video never enters JS memory for display**: `<video src=assetUrl>` streams; `fetch()` on media only for explicit byte work (hashing, a waveform decode, a reference upload, a screenshot scratch, an export).
4. **Events and commands carry handles, never Blobs or ArrayBuffers.** *Instrument:* `assertPayloadSerializable` on every emit in development.
5. **Tab switches cost zero media work**: the canvas stays mounted, stores, the URL cache and the scheduler's results persist, probes come from the cache. *Instrument:* `urls` and `probeCacheMisses` must not change across a tab-switch loop (the test simulates five loops over fifty keys).
6. **Decoders are scarce**: one hover `<video>` per surface, one fullscreen, one preview, two `IngestQueue(2)` instances; derived media runs in bounded lanes. *Instrument:* `activeVideoSlots` / `peakVideoSlots` (probes count too); `media q` in the HUD.
7. **Any byte duplication is a named decision**, never an accident. The named ones: browser-mode session files sent to the Library (copied under `libmedia:`), the Library preview's one screenshot scratch, graded pictures (derived, in memory only), card thumbnails (`thumb:`, about 30–50 KB per picture) and waveform records (`peaks:`, 2.5 KB per media) — derived caches, never collected, cleared by a factory reset. Content-keyed posters are the opposite of a copy: one record per file, shared by every card that shows it.

And one more, the rule the scheduler and the clocks exist for: **idle means idle.** With nothing playing, no gesture and an empty queue, no animation frame is requested, no scheduler flush runs, no React commit happens and no store is written. `tests/media.idle.test.ts` advances 10 s of fake time with the scheduler, the three clocks, a paused playback loop and a sleeping draw loop armed, and counts zero frames and zero flushes; it also checks that an Inspector set to `still` requests nothing and that a playing video ticks only while it plays.

### The life of one video

```text
1. DROP        the card is born with its kind and needsProbe; the probe queue decodes ONE frame →
               poster:h:<hash> (1280 JPEG) + thumb:poster:h:<hash> (480 WebP) + avgColor + facts, through storePicture;
               one settle writes the facts and the box. A second drop of the same file: a cache hit, no decoder,
               the SAME poster and thumbnail.

2. CANVAS      in view, the card shows its thumbnail (decoded before it is shown); below zoom 0.25 its colour;
               at deep zoom the 1280. Hover: after the 150 ms intent one <video> (slot canvas.hover) streams the file
               through the asset protocol over the kept picture, revealed on its first frame. Nothing is fetched.

3. INSPECTOR   one click selects: MediaView (slot canvas.inspector) mounts <video src=the same URL>, loops inside
               effectiveTrim at effectiveSpeed through attachPlaybackLoop, drives clocks.inspector (the strip's
               line follows by a mapped view), stamps mediaDurationSec once through the patch queue. A speed
               drag: useLiveEdit → the preview follows → release → ONE speed.set → one undo step. A grade drag:
               the overlay leases the one renderer, re-bakes at most once per frame → release → ONE adjust.set →
               the card's graded picture is rendered at its tier's edge, in memory.
               Shift+F: the fullscreen viewer takes the slot AND the lease; the Inspector shows the poster.

4. STUDIO      the graph index emits studio.poolChanged {ids}; the Studio re-reads ctx.media.pool() →
               { handle: {src:"file", path}, meta: { kind:"video", durationSec, posterKey, tags… } } — the same
               handle, the same URL, no re-read, no re-probe. Its Media tile shows the same thumbnail. Dropped on a
               timeline it is a clip; the Preview makes its element on demand (slot studio.preview), pre-makes
               the next two seconds' clips, draws Clip.adjust through the leased renderer, and the video is the clock.

5. LIBRARY     Send to Library passes the blob key / poster key as REFERENCES: one br_<fingerprint> item, no
               copy; the card learns its twin (libraryItemId).

Switching tabs anywhere along that path performs zero reads, zero probes, zero mints — the Media card's
URL count does not move.
```

## Decisions

### Handles and bytes

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every layer outside the media plane refers to bytes through a `MediaHandle` (`blob` / `file` / `ephemeral`) and carries facts beside it as `MediaMeta`. | Bytes exist once; a handle is cheap to pass, log, persist and compare (`handleId`). | Passing Blobs between slices; a URL as the identity (session-bound). |
| Blob-store keys are opaque and may nest (`poster:genvid:<id>`, `poster:h:<hash>`, `thumb:poster:h:<hash>`); nothing splits a key on `:`. | A key is an address, not a structure; nesting lets a poster or thumbnail be found from its source's key by convention. | Parsing keys. |
| A disk path is canonicalised (forward slashes, lower-cased drive letter) before a handle is built. | One file must have one identity for the probe cache and the waveform record. | Keying on the raw string (two spellings, two records). |
| `ephemeral` handles are never persisted and never cached. | A `blob:` URL is new every session and every re-drop; a cache row could never hit and a stored handle would be dead on reload. | Caching browser-mode drops by size + mtime. |
| The kernel media modules import neither storage nor platform; `mediaWiring.ts` injects the blob reads, `fileUrl`, the probe source, the pool's nodes, the grade stats and the scheduler's frame / idle / busy signals at module evaluation. | The kernel runs in Node tests with no DOM and swaps its dependencies; the app wires once and every hook is wired for free. | Kernel imports of the blob store or the app stores (untestable, circular). |
| `mediaService` is the one door for plugins and agents (`url`, `posterUrl`, `meta`, `pool`, `stats`). | One place to count, one place to change. | Each plugin minting its own URLs. |
| Bytes are read whole only for byte work: hashing, a waveform decode, a reference upload, the Library screenshot scratch, an export. | Display streams through the asset protocol; a whole read for display would defeat the plane. | `fetch()` + blob URL for playback. |
| Any byte duplication is a named decision in this chapter, never an accident. | The counters must explain every byte. | Silent copies. |

### Readiness

| Decision | Why | What we rejected |
| --- | --- | --- |
| "Can this card's media be used?" is `isMediaReady(node)`: a handle, no `needsProbe`, not `unreadable`; `isReadyVideo` / `Audio` / `Image` add the kind. | Readiness is what the card carries: a word written by many writers drifts, and a card that says "ready" but names no bytes is not media. | Comparing `data.status === "ready"`; any status word in node data. |
| `isMediaSettled(data)` (the facts without the handle) is exported beside `isMediaReady`, and `cardMediaOf(...).ready` uses it. | An Audio card with no mirrored bytes draws its source's bytes through the source fallback, so it needs `ready` without a handle of its own. | `isMediaReady` in `cardMediaOf` (it would blank those waveforms). |
| A settled card that names no bytes reads `ready: true` in `cardMediaOf` and simply has no picture key, clip or sound. | Ready means settled; the handle decides what can be drawn. | A word that turns `ready` false. |
| `isDisplayable` = a media type from the manifest AND (`isMediaReady` OR a registered preview). | A plugin's media node gets fullscreen like the built-in cards; the media-type test stays first, so the sequence card (its out port carries a sequence) stays false. | Type lists; dropping the media-type test. |

### Ingest and the probe

| Decision | Why | What we rejected |
| --- | --- | --- |
| Probing happens inside the webview with an offscreen `<video>` / `Image` and a canvas. | The webview's own decoders do the work; no ffmpeg, no sidecar to ship. | ffmpeg / ffprobe. |
| Placeholder cards appear instantly in an 8-column grid; facts arrive as each probe settles. | Five hundred files must not freeze the window; a grid keeps landscape and portrait cards from overlapping. | Waiting for the probes; one pile. |
| A placeholder is born with its kind from its file name (`kindFromName`, else video) and `needsProbe: true`, through `createNode("asset")`. | The extension tells the kind at once; "not read yet" is the fact readiness reads, and it survives a reload so the open sweep can finish the job. | A `processing` status word; a placeholder born `video` and corrected later; hand-built placeholders. |
| Each card's probe is an `ingest.probe` run naming the card, the canvas captured at the drop, lane `ingest`, verb Reading; it moves Queued → Reading when its queue slot opens. | The card's pill tells the truth (waiting or being read); Processes lists the work. | A hidden probe; a run that says Reading while it waits. |
| The probe ends in the one terminal writer (`settleNodeRuns`) on the captured canvas, open or closed, BEFORE the run leaves the registry: done = the facts + `needsProbe` deleted + the declared box; failed = `unreadable` + `lastRun` failed. | A canvas switch mid-ingest must still land the facts on the right document; the card never shows "no run and no outcome" in between. | A background patch to whatever canvas is open; ending the run first and settling after. |
| A frame's probe settles are ONE writer call per canvas (`createSettleBatch`); `takeUnsaved` and the open path flush it first. | Fifty cache hits must be one store commit, and a save or a canvas swap must count this frame's results as content. | One settle per file (one commit per file). |
| The settle patch carries only the facts the probe knows. | An `undefined` in a settle patch deletes a key and is recorded as written. | Always writing every field. |
| The settle's box comes from `withGeometry` on the media card's manifest. | A closed canvas's stored document must get the declared box too; no size literal outside the node standard. | No box (the pending box would stay until the next load); a literal size. |
| The ingest queue runs two probes at once; the Library has its own two. | Decoders are expensive; two keeps the UI responsive and the count bounded. | Unbounded parallel probes. |
| The probe cache is consulted first; a hit settles the card without creating a `<video>`. | A re-drop of a 500-file folder must be near-instant. | Re-probing every drop. |
| A hit counts only while its shared poster still exists; a stale hit is forgotten and probed again. | A partial reset can wipe posters but not the cache. | Trusting the record. |
| Two cards of one file dropped together share one in-flight decode. | The same bytes give the same result. | Two decodes, two posters. |
| Posters of dropped files are content-keyed (`poster:h:<hash>`), shared by every card of the file. | One record, one thumbnail, one URL — the opposite of a copy. | A poster per card. |
| The browser `File` supplies size + mtime; a disk path is `stat`-ed once inside the probe job. | The placeholder grid stays instant; one IPC per file is the price of the cache key. | Stat-ing on the drop event (delays the cards). |
| The probe returns its 480 px thumbnail from the same halving chain that made the poster. | A dropped file needs no second decode for its card picture. | A second decode by the scheduler for every drop. |
| A cache hit calls `storePicture({ sourceKey })`. | With no bytes it writes nothing, waits for the thumb index and makes the thumbnail only when it is missing — no new API. | A separate "ensure thumbnail" door. |
| After every open, `sweepUnprobed` re-reads a `needsProbe` card no run is reading: a disk file is re-probed through the cache, a session file settles failed `SESSION_FILE_GONE` + `unreadable`. | A reload mid-ingest must not leave a card unread for ever; a session `blob:` URL is dead after a reload, and the card must say so. | Leaving the card unread; probing a dead URL. |

### Picture tiers

| Decision | Why | What we rejected |
| --- | --- | --- |
| A card picture has three tiers — the average colour, the 480 px thumbnail, the 1280 poster — chosen by ONE pure function, `pictureTier`. | A card picture must never be bigger than it needs to be. Measured at 400 cards, release build: a cold open reads 552 → 14 pictures (only the cards in view, at the thumbnail tier, together with culling). | The 1280 poster on every card (one full-size decode per card); a picture size per surface. |
| The poster tier starts above 720 device px (1.5 × 480) and ends at 600 (1.25 × 480). | Hysteresis: a card on the boundary never flips; a thumbnail is upscaled at most 1.5× before the poster takes over. If cards look soft on a 4K screen, `THUMB_EDGE` is the one knob. | One threshold; a pyramid of thumbnail sizes (the next step, not built). |
| The colour tier enters below zoom 0.25 and leaves above 0.32 (`isLowZoom`), the SAME pair the canvas's level of detail uses. | One boundary: the tile and the picture always agree; leaving "above" 0.32 (not "at") keeps the two sides distinct. | A second constant pair in the level-of-detail code; one 0.32 threshold. |
| The tier reads the SETTLED zoom (`settledView`, from the canvas store's committed viewport). | No tier flips mid-gesture, so a pan or a pinch costs the cards nothing. | React Flow's per-frame transform; a provider inside the React Flow context. |
| Device pixels = `devicePixelRatio × (uiScale.mode === "css" ? pct / 100 : 1)`. | The Tauri WebView zoom is already inside the DPR; the CSS-zoom fallback is not. A 4K screen at 200 % needs twice the pixels. | Ignoring the UI scale; multiplying the WebView zoom twice. |
| Off the canvas the zoom is 1 (`zoomAware={false}`). | A tile's size alone decides its tier. | Feeding the canvas zoom to other tabs. |
| The colour tier hides the `<img>` (CSS on `[data-tier=color]`) and keeps the last stored tier. | Zooming back in re-uses the decoded picture with no read. | Unmounting the picture at far zoom. |
| Under `lod-low` the card's whole media layer is `display: none` but stays mounted. | A hidden-but-rendered layer cost the fit-all pan about 20 % (measured); unmounting would throw the decoded picture away. | `visibility: hidden`; unmounting the layer. |
| Far zoom-out shows colour tiles, not pictures. | Measured with 450 cards in view, release build: colour tiles 152 fps; decoded pictures 126 fps with a 24 ms p95 frame. | Pictures below the threshold (a micro-thumbnail or a canvas overview layer — possible later, not built). |

### Writing pictures and thumbnails

| Decision | Why | What we rejected |
| --- | --- | --- |
| ONE writer, `storePicture`: the bytes once, the source URL primed, the thumbnail stored + primed + indexed (or `makeThumb` declared), and on `replace` both keys re-primed and every derived result invalidated. | One set of rules for every picture in the app; a replaced picture can never leave a stale thumbnail or a dead URL behind. | Each site calling `setPoster` + `primePosterUrl` itself. |
| `primePosterUrl(` appears only in `pictures.ts` plus a reasoned whitelist of clip-byte writers; `thumb:` is spelled only in `pictureKeys.ts`. | The rule is checkable (`tests/pictureWriters.characterization.test.ts`), not a habit. | Trusting review. |
| A card thumbnail is 480 px on its long edge, WebP at 0.8 (JPEG where WebP cannot be written), under `thumb:<sourceKey>`. | A card at zoom 1 needs at most 720 device pixels; a WebP of that size is about 30–50 KB to read and decode. | Showing the 1280 on cards; PNG; a thumbnail per card. |
| One thumbnail per SOURCE key (the poster, or an image's own bytes), shared by every card of it. | Cards of one file share one record, one URL, one decode. | A thumbnail per node. |
| A changed thumbnail format or bucket count is a NEW key prefix (`thumb2:`); old records stay. | Derived caches are made again on demand; user data is never deleted or rewritten. | A migration that rewrites records. |
| Thumbnails and waveform records are never collected; a factory reset clears them. | Posters are not collected either (C13): a collector must ref-count across the canvas, the Library, the prompts and the Studio first. | Deleting them per writer. |
| Thumbnails are encoded in a pool of two module workers (`createImageBitmap` resize + `OffscreenCanvas.convertToBlob`), let go after 30 s idle; a broken worker sends every later encode to the main-thread fallback for the session. | 400 thumbnails must not cost a pan a long task: measured at 400 cards, all 400 were made in the back-fill window with 0 long tasks. | Encoding on the main thread; a new dependency; retrying a broken worker; one worker running two jobs at once. |
| The thumb index is ONE key-only `listKeys("thumb:")` per session; without a listing it is not authoritative and the jobs ask the store. | "Is it there?" must never read IndexedDB per card. | A `getPoster` per card; a persisted index. |
| On `replace`, `makeThumb(<src>)` is invalidated right after the new bytes are written, and the picture / graded results after the new thumbnail is stored or declared. | An encode of the old bytes is aborted before it can write; a picture read in between would keep a revoked URL. | One invalidate before the write (it would re-run against the old bytes). |
| `makeThumb` returns at once when the index already has the thumbnail. | An invalidate re-runs jobs for their current owners; a thumbnail written by another writer must never be encoded twice. | Always encoding. |
| A write's `makeThumb` need is declared under a per-source owner (`picture-write(<src>)`) at `near` and released when the result lands. | Releasing earlier would drop the job; never releasing would leak needs. | One global owner for every write. |
| `pictures.ts` reads its dependencies at call time (`createPictureWriter(() => deps)`). | `pictures.ts` and `mediaWiring.ts` import each other; binding at evaluation would hit the temporal dead zone. | Binding the scheduler at module evaluation. |
| The back-fill runs on `canvas.opened` and `studio.poolChanged`, waits for an idle slice, and declares `makeThumb` at `background`, the cards in view first, then nearest-first, one job per shared source. | Older canvases get thumbnails with no migration and no cost to a gesture: measured at 400 cards, a pan during the back-fill runs 165 fps with 0 long tasks. | A load-time migration; making thumbnails at mount; visible cards at `near` (they would start outside idle slices). |
| The back-fill decides a card's picture source with `mediaTypeOf` (an image → its own bytes, a video → its poster). | The manifest decides; no type id. | Checking node type ids. |
| While a canvas's thumbnails are made for the first time, visible cards show their average colour (about 20 jobs, roughly half a second). | Showing the 1280 meanwhile would re-create the decode storm the tiers remove. | The 1280 as a stopgap. |

### The media scheduler

| Decision | Why | What we rejected |
| --- | --- | --- |
| All derived media goes through ONE queue; components declare needs and read results. | One place orders work by what is on screen, bounds decoders and the GPU, stops during gestures, and batches results per frame. | Each component starting async media work in its own effect. |
| The queue is a pure kernel module; the app instance `mediaScheduler` lives in `mediaWiring.ts`, built by the pure `schedulerDeps(env)`. | The kernel may not import the app store, the gesture engine or the perf counters; the busy rules are tested with fakes while the singleton uses the live sources. | A scheduler inside `mediaService` with app-shaped dependencies; inlined browser globals. |
| Lanes: io 6, encode 2, gpu 1, decode 1, worker 1. | Reads are cheap and parallel; encoders are a worker pool of two; one GPU render and one in-page decode at a time keep frames smooth; the worker is one process. | Unbounded parallel work; one shared limit. |
| A job's priority is the minimum over its owners; FIFO inside one priority. | A card in view beats the back-fill; the declare order is the work order. | Per-job priorities with no owners. |
| `declare` REPLACES an owner's needs; a job no owner needs is dropped or aborted. | A card that scrolls away cancels its own work with one call. | Needs that pile up until released one by one. |
| An aborted running job keeps its lane slot until it settles; its late result is ignored. | The work is still really running; freeing the slot at abort would let seven decodes run at once. | Freeing the slot at abort. |
| One key = one job = one result, kept for the session — failures too (their `code`); a cancelled job leaves no result. | Two cards of one picture share one job; `UNDECODABLE` must never retry in a loop. | Retrying failures on the next declare. |
| Busy (interaction, wheel / pinch gesture, transport playing) holds `holdWhileBusy` jobs, except io at priority ≤ visible; a background job is always held. | Nothing heavy starts during a gesture or playback; a visible card's picture read is cheap and wanted. | Holding by the handler flag alone (background io would start mid-gesture). |
| Held work resumes through `watchBusy` (`interacting` turning false; the transport clock's `pause` / `ended`), listened to only while a job is held. | The scheduler cannot know when a gesture ends; these sources cover every end of a busy spell, and it re-checks `isBusy()` itself. | Polling with rAF or idle while busy; subscribing to every clock publish (per frame during playback). |
| Background jobs start only inside `requestIdleCallback` (timeout 2 s), one idle request at a time; where it is missing, a 32 ms timer (rAF's fallback is 16 ms). | Background work never competes with a frame; a 0 ms timer would give no real idle gap. | Starting background work on every completion; a 0 ms fallback. |
| Completions wait for ONE rAF flush per frame; no frame is requested while nothing has completed. | A screen of cards commits once per frame; idle means idle. | Writing results at completion time (a React commit per job). |
| A completed but unflushed key counts as done for `declare`, but `peek` shows it only after the flush. | A re-declare in that frame must not run the job twice; React sees results only at the flush. | Exposing results at completion. |
| A job whose kind has no handler PARKS and starts when the handler registers; the HUD counts it as waiting. | A card may declare before a plugin registers its handler. | Failing at once with a result kept for the session. |
| `invalidate(prefix)` forgets results and re-runs them for the current owners; a running job for the key restarts. | A replaced picture must not be delivered from the old bytes. | Letting the running job finish. |
| Job keys wrap the source and close with `)`. | Invalidation is by prefix: `makeThumb(poster:a)` must not match `makeThumb(poster:ab)`. | `makeThumb:<src>`. |
| A `ctx.need` child is declared under a synthetic owner of its parent and follows its priority. | Releasing the parent cancels the child; needs never leak. | Sharing the parent's real owner names. |
| A listener's error is rethrown on a microtask. | One broken listener never starves the rest, and the error still reaches the Terminal. | Swallowing it. |
| Spans for jobs of 4 ms or more (`media.<kind>`), `mediaQueued` per job, `stats().scheduler` nested per lane, the HUD's `media q` = waiting / running. | The HUD answers "is media work in the way?" at a glance; the per-lane detail is one tooltip away. | Flat per-lane fields; perf calls from the kernel. |
| The jobs are registered by an explicit `armMediaJobs()` from the app shell. | `mediaWiring.ts` is imported by most tests; registering at evaluation would start idle timers, IndexedDB reads and failing encodes in every Node test. | Registering at module evaluation. |
| A URL the cache replaced, or a graded URL the LRU evicted, invalidates the results built on it. | Results last the session; a revoked URL must never be handed out again. | Never evicting graded results; re-reading on every mount. |

### Card media

| Decision | Why | What we rejected |
| --- | --- | --- |
| A node component renders media ONLY through `CardMedia` / `CardPicture` / `CardWave`; a test greps the card folders. | One place owns the tiers, the needs, the swap, the hover and the repair; a card cannot drift. | Media code in each card. |
| `cardMediaOf(node)` is the one description of a card's media, from its data and the manifest's `ui.media`; without `ui.media` the out port's media decides. Memoised per data object, type and manifest. | The shell, the cards and agents agree; a re-render gets the same object; installed apiVersion-1 plugins never declare `ui.media`. | Per-component derivations; requiring `ui.media` of every plugin. |
| One `asset` manifest serves video, image and sound; a sound card draws its waveform and never a picture. | The kind is a fact the probe learns after the card exists; the card keeps its id, edges and notes. | A node type per media kind. |
| `ui.media.sourceFallback`: an Audio card with no bytes of its own draws its source card's bytes through `facts.source`. | Older Audio cards keep their waveform; the graph index already resolves the source. | A migration copying bytes; a graph scan per card. |
| A card picture is ONE persistent `<img>`, never `loading="lazy"`, never unmounted. | Culling decides what mounts; an `<img>` that remounts decodes again. | Lazy images; a remount per tier; a second element per tier. |
| Decode before swap: the src changes only after `decode()` of the new URL resolved; a stale decode is ignored; a failed decode keeps the old picture. | A tier change, a thumbnail or a graded picture arriving never paints an empty frame. | Setting `src` directly. |
| The swap is created once per mount and never disposed. | StrictMode re-runs effects on the same instance; a disposed swap would ignore every later `set()`. | Disposing on unmount. |
| `set` is called only when the target URL changes. | A permanently undecodable URL would otherwise decode in a loop. | Calling `set` on every render. |
| A remounted picture starts on a URL that decoded earlier this session (`wasDecoded`, the newest 1024). | A sequence card's deck posters remount on every still ↔ live swap; with this the swap paints 0 empty frames (measured). | A deck mode in the shell; living with a one-frame flash. |
| A picture that cannot be shown keeps the colour and, for a video with clip bytes, declares a `posterRepair` need. | The broken-image glyph never shows; a poster is never left empty. | A raw `<img>` with an `onError` handler per card. |
| `usePicture` declares the plain tier and the graded job together under one owner; the plain picture shows until the graded one lands; the mounted card pins the graded key. | A grade held during a gesture must not leave the card blank; an evicted URL must never be under a live `<img>`. | Declaring only the graded job. |
| Before the first result, and after a "missing" answer, `usePicture` uses a URL the cache already holds (a peek, never a read). | A remount never flashes; a writer that primes without `replace` emits no `media.urlReplaced`. | Re-reading on every mount. |
| `useNeeds`: one owner per component; declare on a key change, reprioritise on a priority change, release on unmount. | A re-declare to change priority would abort a running job. | Re-declaring on every priority change. |
| A card's priority = interactive when selected or hovered, else its visibility class (visible / near / background) from the settled view; an owner the canvas does not know counts as visible. | Work goes to what the user looks at, read from per-id facts, never the whole graph, never per frame. | A whole-graph selector per card. |
| The visibility classes recompute when the view settles, a drag ends or the card ids change. | A pan frame costs nothing; the classes are right when the gesture ends. | Recomputing per frame. |
| The settled view is published from the canvas store's committed viewport (`subscribeViewport` is its door); a write that lands while busy is published when busy ends. | It never follows the per-frame transform, and only `src/state` subscribes to the canvas store. | A React Flow `transform[2]` subscription; widening the selector gate. |
| ONE hover intent (`cardHover()`): 150 ms over the card, started by a REAL pointer move (the coordinates changed) after the last wheel, not busy when it fires, never the first move after a gesture; any gesture ends it. | A card sliding under a still pointer during a wheel pan must not start a video; one instance keeps the `canvas.hover` slot at one decoder (I17). | Counting every `pointermove`; an instant hover checked only on enter. |
| The hover video mounts over the kept picture at opacity 0 with `poster=` the shown picture, and is revealed on its first `requestVideoFrameCallback` (`playing` as the fallback). | Measured at 400 cards, release build: blank frames on hover 5 (a dropped clip) and 7 (a generated clip) → 0; the first video frame lands about 250 ms after the hover begins, the 150 ms intent included. | Swapping the poster for a bare `<video>`; revealing on `loadstart` or `canplay`. |
| A card resolves its clip URL only while live (`useMediaUrl(live ? clip : null)`), and only inside `CardMedia`. | Twenty cards resolving their clips' blob URLs at mount made a populated canvas crawl. | Resolving at mount. |
| The live video drives `clocks.hover` with its owner as the source id. | The transcript card's lit word follows the clip; a hover in the Studio or the Library must not light a canvas card. | React state per frame; the node id as the source off the canvas. |
| On the node shell `CardMedia` draws no "AUDIO" corner mark (`waveMark={false}`). | The header already names the card, and it saves three elements on every still sound card. | Keeping the mark and hiding it with CSS. |
| `CardWave` always passes `allowInPageDecode: false`, draws a dotted line until the waveform exists, and redraws its lit part imperatively at most once per frame, only while `clocks.inspector` names its card. | A card mount must never read a whole file; the playhead costs React nothing. | Decoding at mount; a playhead in React state. |

### Other surfaces

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Studio's clip tiles, Media pane and subprojects, the sequence card's Add videos popup, the Library grid, the Documents clip card and the Prompts tiles draw through the card media layer at the thumbnail tier. | One picture pipeline for every surface; a 1280 per tile was the decode cost of a large grid; measured in the Studio: 40 pool pictures at 480 px, 0 blank frames over 20 hover samples. | An `<img>` of the 1280 per tile; a hover `<video>` of each surface's own with no poster. |
| Off the canvas the hover is CONTROLLED by the surface (`hovered`), not the app hover intent. | Their entries carry canvas node ids: writing the app hover slot would make the hidden canvas card play and feed the canvas's one hover slot from another tab. | Sharing `cardHover()` across surfaces. |
| Every off-canvas owner is `<surface>:<id>:<useId()>`. | `declare` replaces an owner's needs; the canvas stays mounted behind every tab, and the Studio and the strip can show the same clip. | The bare node id (a pool card would release the canvas card's picture need). |
| Each surface keeps its own video slot (`studio.hover`, `library.hover`, `docs.card`). | The count per surface stays readable. | Sharing `canvas.hover`. |
| `cardMediaFrom(facts)` describes an entry that is not a node: an image shows its poster or its STORED bytes, never the original file; a repair only for a blob-backed video. | The same picture rules without faking a node. | Faking a node for `cardMediaOf`. |
| A drag ghost uses `peekPictureUrl` (the cached thumbnail, else the cached 1280). | A drag never waits on a read. | Reading the picture on drag start. |
| `usePosterUrl` stays defined for a player surface; no card calls it (a grep test). | Card pictures are scheduler needs at a tier. | A per-card 1280 read. |
| Plugins reach the layer through `ctx.media.usePicture` / `usePeaks` (the host prefixes the owner with the plugin id) and `BCV.CardPicture` / `CardMedia` / `CardWave` / `cardMediaOf` / `cardMediaFrom`. | An installed plugin draws media on the same rules and cannot collide with core owners; a bare host answers pending / null. | Plugins minting their own URLs or decoding their own pictures. |

### Posters and the repair

| Decision | Why | What we rejected |
| --- | --- | --- |
| Posters are 1280 px on the longest edge, JPEG quality 0.9, the source of every smaller picture; shown themselves only by the Inspector, the fullscreen viewer and a card at deep zoom. | A preview or a deep-zoomed card must not stretch; one constant fixes every producer. | A per-surface size; a poster per tier. |
| The downscale halves step by step with high-quality smoothing. | A large one-pass reduction loses detail. | One `drawImage`. |
| The frame is taken at 1 s (10 % of a very short clip); a near-black frame gets one retry at a quarter of the clip. | Clips fade in from black; a black poster says nothing. | Always the first frame. |
| The 1 × 1 average-colour readback is guarded; a tainted canvas costs the colour, never the poster. | A foreign origin without CORS must not lose the picture. | Letting the readback throw. |
| A source asks for CORS only off-origin (`crossOriginFor`). | Same-origin and `blob:` URLs need nothing; a needless CORS request can fail a load. | `crossOrigin` everywhere. |
| A generated video's poster is proven (decoded) before it is stored; a failed proof decodes the clip's first frame locally. | The provider's thumbnail is best-effort; the local decode is the same probe every dropped file gets. | Trusting the provider; a retry button. |
| The sweep on a canvas open reads KEYS only: one `listPosterKeys()` per session, `hasKeys` for a key the listing lacks, each poster key checked once per session; a missing poster becomes one background `posterRepair`, visible cards first. | Measured at 400 cards, release build: poster reads in the 20 s after a warm open 152 → 0. | A `getPoster` of every ready video on every open; wrapping `setPoster` to keep a set current; trusting a stale listing (it would overwrite a good poster). |
| An adapter that can neither list nor check keys makes the sweep declare nothing. | Without a keys-only answer, the drawn failure is the only honest door. | Falling back to `getPoster` per card. |
| The sweep's declarations accumulate under one owner, `posterRepair.sweep`. | `declare` replaces an owner's needs; a canvas switch must not drop the previous canvas's pending repairs; finished keys keep their result. | One owner per canvas (never released). |
| A take that is a file on disk gets its picture from the `filePicture` job under `filepic:<hash of the canonical path>`, declared lazily (visible takes only) at background priority; the pictures live in the blob store, never in the kit folder. | One key per file lets two plans share a picture; lazy + background keeps 1,000+ imported takes from decoding at once or during a drag / playback; the kit folder belongs to the owner. | Decoding every take on import; writing thumbnails next to the files; a per-plan key (duplicates); a Storyboard-private decoder (a second writer of card pictures). |
| A sweep repair carries `missing: true` and the swept canvas id. | A missing poster needs no read; the patch belongs to the swept canvas even after a switch (the patch queue forwards it to the stored document). | Capturing the open canvas when the decode finally runs. |
| The repair is keyed by the POSTER key; its colour / size patch goes to every card of that canvas showing the key. | Cards sharing a poster share one repair, and all need the colour. | One repair per node id. |
| The drawn-failure door reads the stored poster first: one that decodes is kept and only its derived pictures are remade (`storePicture` with `alreadyStored` + `replace`). | A URL revoked mid-decode or a bad thumbnail must never overwrite a good poster with the first frame. | Always overwriting with the first frame. |
| Every repair writes through `storePicture` (`replace`) and patches through the background patch queue. | The thumbnail is made again and every derived result is forgotten; a repair is not a user action, so it takes no undo step. | A manual `setPoster` + prime; `updateNodeData`. |
| A repair that fails is kept as the session's answer (`UNREPAIRABLE`). | No retry loop on a clip that cannot be decoded. | Retrying on every mount. |
| A library's pictures are made again only on demand (Settings → Library hygiene). | Posters are content-keyed and never collected, so a migration would re-read every clip at boot. | A migration. |
| Deleting a canvas never deletes posters or thumbnails; canvas duplication shares keys (C13). | Pictures are shared across canvases, the Library, prompts and the Studio; a future collector must ref-count first. | Cascading deletes. |

### URLs

| Decision | Why | What we rejected |
| --- | --- | --- |
| One object URL per blob-store key per session, shared by every tab. | Every consumer needs the same stable `src`. | A URL per mount. |
| URLs are never revoked (C25). | A picture is shown again every time a card remounts (culling, a pile, a tab); revoking would cost a store re-read plus a new URL each time. | Revoke on unmount; a garbage collector (a measured future decision, not a drive-by). |
| `prime(replace)` revokes the URL it orphans and emits `media.urlReplaced`. | A replaced key must not leak a URL, and neither a mounted consumer nor a scheduler result may keep a dead one. | Silent replacement. |
| A key whose bytes are absent is remembered as missing. | One store read, not one per tab switch. | Re-reading a missing key. |
| Concurrent reads of one key share one in-flight promise; a prime clears an in-flight read. | Two mounts in the same frame must not read twice; a racing read must not overwrite new bytes with old. | Independent reads. |
| `getMany` reads the unknown keys of a batch in ONE readonly transaction. | A screen of thumbnails is one IndexedDB transaction, not thirty. | A read per key. |
| Foreign minters register their URLs with the cache. | `stats()` must count every object URL, whoever minted it. | Uncounted scratch URLs. |
| `useMediaUrl` keys its effect on `handleId`, scopes its state to it, and resolves a failed read to `null`. | A new handle object with the same id must not re-resolve; a failed read must never be an unhandled rejection. | Object identity; unscoped state. |

### Decoders and surfaces

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every mounted `<video>` / `<audio>`, on screen or offscreen, reports a slot; the registry is pure bookkeeping. | The count is the instrument; the rule is enforced by tests reading the sources, not by refusing mounts. | A gatekeeper that refuses to mount. |
| One preview box (`MediaView`) serves the Inspector, the fullscreen viewer and the Library's pane. | One decoder while previewing (I17); one place for trim, speed, grade and the playhead. | A `<video>` per surface; a Library clip editor of its own. |
| `MediaView` yields to the fullscreen viewer and to a hidden canvas tab — never to a card's hover preview. | The fullscreen viewer replaces the preview; a hidden canvas must not keep decoding and driving the Inspector clock; unmounting on hover would restart the clip every time the mouse crossed a card. | Suppressing hover previews; pause-and-resume. |
| A hover preview may briefly be a second decoder. | Rule 6 allows a hover card a decoder of its own surface. | Blocking hovers while the Inspector plays. |
| A yielding box gives up the grade lease too (images included). | A re-run of the Inspector's lease effect would steal the canvas from the visible viewer. | Yielding the video only. |
| `MediaView`'s poster is a scheduler need at the poster tier, priority interactive. | One read path for every picture. | A separate poster hook. |
| The Studio preview may hold two decoders during a transition and pre-makes the next two seconds' clips (at most eight live). | A crossfade needs both frames; a cut boundary must be a frame, not a stall. | Drawing transitions from posters; making elements at the cut. |
| `mediaDurationSec` is its own field, stamped through the background patch queue; `durationSec` keeps meaning "requested". | A re-run re-requests `durationSec`; overwriting it with the decoded 8.04 s would snap to another catalog duration; the stamp is not a user action. | Overwriting `durationSec`; a snapshot per stamp. |
| `media.screenshot` takes the frame of the mounted preview (newest surface wins) and is `NOT_READY` otherwise. | "What you see is what you get" — an offscreen decode could land on another frame. | An offscreen decode at the playhead; a Library round trip. |
| Node double-click reveals the Inspector; fullscreen is the preview's double-click, Shift+F or `media.fullscreen`. | Plain F is "fit everything"; the Inspector is the video player. | Overloading F by context. |
| The native control bar is off while the grade overlay paints; a click toggles play. | The bar is painted inside the `<video>`, under the opaque canvas — invisible but clickable. | Insetting the canvas above the bar (an ungraded band). |

### Playback clocks

| Decision | Why | What we rejected |
| --- | --- | --- |
| A playhead is a CLOCK (`createPlayClock`): one mutable frame, imperative readers, discrete events. Never React state, never a store field written per frame. | Measured at 400 cards, release build, panning while the Inspector plays a clip: about 11 store writes per second → 0, and the pan holds the display's 165 fps. | A zustand playhead written on every display frame; a React render per frame. |
| Three clocks: `inspector`, `transport`, `hover`. | Each domain has one driver and its own readers; a hover never moves the Inspector's playhead. | One shared playhead. |
| The newest driver wins; the old one reads `active === false` and its loop pauses its media. | Two surfaces never fight over one playhead; a newly mounted preview takes over cleanly, with no pending seek of the previous clip. | First claim wins; a sequence-numbered seek store. |
| Driving a different source resets the time to 0; taking the clock from a playing driver emits `pause` for the old source. | Readers filter by `sourceId` and must see the old source stop. | Publish-only notifications. |
| Cross-surface sync rides discrete events (play, pause, ended, rate, seek, seekRequest); `requestSeek` never moves the time itself, only the active driver acts on it. | A surface asks; the driver moves the media and publishes. | Per-frame mirrors between stores. |
| `subscribeEvery(step)` fires only on a bucket, play-state or source change; `useClockEvery(clock, 0.25)` is the most a React component may take; per-frame visuals use `useClockDom`. | React renders at most four times a second for a readout; the playhead line and the lit waveform cost no render. | Returning the mutable frame to React (React could never see it change). |
| `attachPlaybackLoop` is the ONE loop over a playing element: rVFC-paced (rAF for audio), only between play and pause / ended, the trim wrap inside, one publish per tick. | A paused element requests no frame: 10 s of fake time with everything paused requests 0 frames. | A perpetual `requestAnimationFrame` while a video is mounted. |
| The loop's own trim wrap is published but never announced as a seek. | A looping clip must not commit the strip's transport once per loop. | Emitting `seek` on every `seeked`. |
| At the media's own end a looping clip swallows the browser's `pause` and jumps to In on `ended`. | rVFC's last frame sits one frame before the end, so an untrimmed clip would stop instead of looping. | A larger end tolerance (cuts the loop's tail); the native `loop` attribute (ignores In). |
| A refused `play()` tells the clock it paused. | The clock must never say "playing" over a stopped element. | Ignoring the rejection. |
| Playback pauses while the document is hidden and resumes only what it paused (`pauseWhileHidden`). | A hidden window must not decode. | Pausing everything and resuming everything. |
| `MediaView` / `AudioView` drive the Inspector clock only with `clock="inspector"`; the fullscreen viewer drives none, and its `AudioView` keeps a private clock for its own drawing. | The Inspector and the Library pane are the players whose time other surfaces follow. | A second drawing path with React state for fullscreen sound. |
| `kernel.inspectorPlayback`: `play` (the default: a video plays and loops; a sound waits for its button) or `still` (the poster until a click), written through `settings.set`, for the canvas Inspector only. | "The Inspector is the player", with zero per-frame React work either way. | `autoPlay = (mode === "play")` (sound cards would blast on select); tying the Library pane to it. |
| The strip under the canvas follows the Inspector by events — pause, seek and ended commit its transport once each — and its line reads a `mapClock` view; a strip seek asks back and does nothing within 0.03 s of the Inspector's time. | No per-frame mirror between two stores; the Inspector's own commit coming back stops by itself. | Two subscriptions mirroring per frame plus an echo-guard flag. |
| The media scheduler counts the transport playing as busy. | A playing timeline must not compete with thumbnail encodes, graded renders or decodes. | Media work during playback. |
| `browserFrames` reads `requestAnimationFrame` lazily from the globals. | The views hold no bare rAF and the module stays headless. | A per-view copy. |

### Waveforms and sound

| Decision | Why | What we rejected |
| --- | --- | --- |
| A waveform is a `peaks` need persisted as `peaks:<mediaKey>` (640 floats, 2.5 KB); made by the Python worker when it runs (streamed, no size cap), from bytes in hand, or by an in-page decode only for a surface that allows it — a card never. | No launch recomputes a waveform, no card mount reads a whole file, and a four-hour file still gets one when Python is set up. | A per-URL memory cache (recomputed every launch, a whole-file read on each first view); decoding at card mount; a Rust decoder (a new crate — ask first). |
| A thin io-lane coordinator with three maker jobs (`peaksWorker` on the worker lane, `peaksDecode` / `peaksBytes` on the decode lane), each held while busy. | One handler has one lane; record reads must not queue behind decodes; no two in-page decodes run at once; a card's and an inspector's need share one worker task per media. | One handler on the worker or decode lane; calling the worker or the decode straight from the parent (no bound, no hold, no dedupe). |
| Each maker writes the record it made. | Two parents waiting on one maker would otherwise both write. | Persisting in the parent. |
| Three top-level keys per media — a card's (`peaks`), a surface that may decode (`peaks.decode`), bytes in hand (`peaks.bytes`); a made waveform forgets only the FAILED answers of the others, now and on the next frame. | A card's `DEFERRED` answer is kept for the session and must not block the inspector's decode; a card must pick up the record once it exists. | One key per media; invalidating by prefix (it would re-run good answers too). |
| A 0-byte record means "over the in-page cap", and the streaming worker may still try; a flat line is final. | The cap exists only because the in-page path holds the whole file in memory. | Treating 0 bytes as final for ever (Python installed later would never help). |
| Deferred disk files are asked again when the Python worker says hello. | Cards mount before the worker's hello; without the retry a desktop card would stay dotted until inspected. | Polling; asking the worker at mount whatever its state. |
| A file the page cannot read throws with a code and is not saved; an undecodable container saves the flat line. | A missing file is transient; an undecodable one is a final answer that must not trigger a whole-file read every session. | Turning every failure into a saved flat line. |
| Media with no persistent identity (a session URL, a file that cannot be stat'ed) keeps its waveform in session memory. | It has no key that survives the session. | Persisting under a URL. |
| The worker's `peaks` task has a 300 s timeout; its answer is validated (`PeaksResultSchema`), resampled to 640 buckets and clamped to 0…1. | A long file streams for a while; the wire is untrusted. | Trusting the reply's shape. |
| The Python worker runs `peaks` on its LIGHT lane (with `pyInfo` and `probeAudio`). | A long transcription on the heavy lane never blocks a waveform. | One queue for every Python task. |
| Only `AudioView`, the Studio timeline's clip waveform and the Library pane may decode in the page; `decodePeaksInPage` is imported by the job alone (a grep test). | A whole-file decode happens once per media, ever, where the user opened the clip. | Letting any surface decode. |
| A generated clip's waveform is made once from the bytes in hand (owner `gen:<nodeId>`, background), and the need is released when the result lands. | A blob clip has no file a worker can stream; keeping the need declared would keep the clip's Blob alive all session. | Decoding it on first inspect; leaving the need declared. |
| A sound surface off the canvas passes its own waveform owner (`CardWave`'s default is `<nodeId>#wave`). | Two mounts sharing one owner would release each other's need. | One owner per media. |
| `isFlatPeaks` compares against the value rounded to a float32. | The array stores 0.06 rounded; a double compare never matched, so "no audio" never drew dotted. | Comparing with the double. |
| The Audio card mirrors its video's bytes (`kind: "audio"`) — a reference, never a copy; with a handle and no `needsProbe` it is ready by the facts. | One duck-typed predicate (`isReadyAudio`) lets the pool, the Library and the sequences take it without naming the plugin; no second copy of the media (I16). | Extracting a WAV in the webview; a constant status word. |
| `mediaTypeOf` answers `audio`; `dataTypes: ["media"]` means image or video, never audio. | The grade must never apply to sound; sound gets its own sections and preview. | A separate "sound" registry. |
| Sound has its own stage (`AudioView`): the waveform large, a play button, click-to-seek. | A picture box is the wrong shape for sound. | A black video box. |
| `AudioView` and every `CardWave` draw through one `drawWave`. | Every sound card and its stage look the same. | Per-surface drawing code. |
| The HUD's `peaks` cell reads made / read this session. | It shows whether waveforms come from records (cheap) or are being made. | Dropping the cell. |

### Trim, speed and the gesture contract

| Decision | Why | What we rejected |
| --- | --- | --- |
| Trim and speed are `node.data` parameters; the stored bytes never change (I16). | A parameter is undoable, copyable, exportable and free; a re-encoded file is none of those. | Writing a trimmed file. |
| Ranges and defaults live only in `editSchema.ts`; the sliders, the commands and `describe_command` derive from it. | Schema first: one source of truth, no drift. | Ranges typed into UI code. |
| A slider's live value lives in `useLiveEdit`, never the store; the commit command snapshots once (I19). | A live store patch plus a snapshot at commit would capture the post-drag state and undo would be a no-op; the override gives fifty moves → zero entries, one commit → one step, undo → the pre-gesture value. | Live store patches; a gesture-start snapshot from the UI. |
| The commit handlers clear the override in `finally`; the section clears it on unmount. | A refused or abandoned gesture must not leave the preview on a value the store never got. | Leaving the override. |
| A window that covers the whole clip is stored as no trim; speed 1 is stored as no override. | Absent = default keeps documents small and comparisons simple. | Storing defaults. |
| A focused slider or checkbox is not "typing" (`isEditableTarget`); the slider blurs after a drag. | A focused range input swallowed Ctrl+Z — undo "did not work" after every speed change. | Special-casing undo. |
| Speed lives in the Adjust tab; trimming happens on the strip under the canvas. | In / Out are adjusted on the timeline; the Inspector is for quick viewing and adjustments. | An Edit tab with a trim range. |

### Colour grading

| Decision | Why | What we rejected |
| --- | --- | --- |
| `AdjustSchema` is the only place a range lives; slider metadata is declared in the call that builds each field. | A range typed into UI code is a bug (a test greps for one); agents read the same descriptions. | Parallel UI tables. |
| The maths runs in sRGB space and is baked into one 33³ LUT that the preview and the export both apply. | Preview = export by construction — nobody re-implements the chain in a second place; sRGB is the approximation consumer tools ship, and it is stated. | Linear-light maths; a per-pixel shader mirrored in ffmpeg. |
| Brilliance is a per-pixel approximation of a local-contrast operator. | A LUT sees one pixel; the approximation is documented. | A spatial brilliance pass (would break preview = export for a headline control). |
| The LUT uploads as RGBA8; the float bake stays for tests and export. | WebGL2 does not guarantee filtering of float textures; 8-bit trilinear is what every preview app ships. | Float textures behind an optional extension. |
| The spatial pass (sharpen, clarity, vignette, particles, feather) is a second fragment pass, skipped when all five are 0, documented "near-identical" to its ffmpeg mapping; the feather is the one knob that writes alpha, and the renderer's canvas carries an alpha channel for it (graded card pictures are WebP so the transparency survives). | A LUT cannot see neighbours; the mapping is stated. | Folding sharpen into the LUT (impossible); dropping the controls. |
| Grain is re-seeded per frame on screen and fixed in graded pictures. | Moving grain is the look; a card picture must be stable. | One seed everywhere. |
| ONE `GradeRenderer` with a claim / release lease; its canvas is moved into whichever box holds it. | One GL context app-wide (I17); a context belongs to its canvas, so one canvas cannot be in two places. | A canvas per box; `transferControlToOffscreen`. |
| The parked canvas stays invisible until the first draw of the current source. | The front buffer survives re-parenting; the previous node's frame would cover the next node's poster. | Showing at once. |
| Context loss is refused and rebuilt on restore; a lost context reads "paused", not "needs WebGL2". | The browser restores contexts; the notice must be truthful. | Treating loss as absence. |
| Foreign-origin media loads with `crossOrigin="anonymous"`. | The asset protocol answers CORS for the window origin; without the attribute the frame is tainted and the upload throws. | Proxying files through blob URLs (a whole read per clip). |
| Baked LUTs are cached (eight, LRU); bakes are coalesced to one per animation frame during a drag; the grid stays 33³. | A value returned to never bakes twice; a bake (about 4 ms, about 10 ms with HSL) fits a frame; a coarser drag-time grid would band mid-gesture. | A bake per input; a 17³ drag LUT; a worker bake. |
| The preview's drawing buffer is capped at 1920 px. | A 4K clip previews at 1080p-class cost in a box far smaller than that. | An uncapped buffer. |
| A graded card picture is the TIER's picture rendered at the tier's edge (`GRADE_EDGE`: 480 for a thumbnail, 1280 for a poster) by the `graded` job: gpu lane, one render per frame, never while busy. | A thumbnail-sized card never pays a 1280 render; a graded copy is never larger than the picture it grades; a drag or playback never waits on the GPU. | One 1280 render per card in its own effect, on the main thread; rendering the original of a disk image. |
| The graded job key puts the source first (`graded(<src>)(<tier>:<hash>)`) and IS the LRU key; an eviction invalidates exactly that job. | A replaced picture invalidates every tier and grade of its source by one prefix; the scheduler never hands out a revoked URL. | A separate LRU key space with a mapping. |
| Graded pictures are an in-memory LRU of 200 object URLs registered as foreign and revoked on eviction — never the blob store (I16). | Stored bytes never change; the stats must count them; a picture is re-renderable. | A new blob key per grade. |
| Mounted cards pin their graded key; the LRU evicts the oldest unpinned entry and may exceed 200. | An evicted URL under a live `<img>` is a revoked URL — the card would go plain for good. | Re-rendering on eviction; a bigger cap. |
| Cards re-render on a commit only; the hover `<video>` stays the raw clip. | A card must not re-render per slider input; a hover is a second decoder at most briefly and must not steal the lease. | Live card pictures; leasing the renderer to hovers. |
| The live grade rides `useLiveEdit.adjust` as the whole grade; the commit is a one-field patch. | The renderer re-bakes from one object; the command merges the patch over the stored base. | A patch-shaped override. |
| Identity is stored as nothing. | Absent = identity is the schema's own rule; documents stay small. | Storing zeros. |
| Grade equality is the canonical value string in schema order; the hash is only a cache key. | A 32-bit hash must never decide whether to write an undo step; key order must not matter. | Deep-equal on objects. |
| Patches are strict at every level; the reserved `lut` slot is not patchable. | A stripped typo is a lie to an agent; a stored LUT id nothing applies would confuse "pristine". | `.passthrough()`. |
| A malformed stored grade reads as identity; the bytes stay until the next write. | The tabs and the renderer must never see half a shape; a migration must not invent a repair (I20's spirit). | Throwing; rewriting on load. |
| The grade clipboard is session-only module state; `adjust.copy` may take only named parameters. | A copied grade is a gesture, not a document fact; partial copies let one parameter travel. | The OS clipboard; persisting it. |
| `adjust.paste` is one undo step for the whole paste; nodes already carrying the grade are skipped. | One user action = one snapshot. | A step per node. |
| The eyedropper reads the source pixel through a 2D canvas and is view state. | The HSL masks classify the ungraded colour; no second GL context; the values are the commands. | Reading the graded canvas. |
| The Studio's compositor and export draw `Clip.adjust` through the same leased renderer. | One renderer, one look, in preview and export. | A second renderer for clips. |
| `gradeContexts` must read 1. | I17's instrument. | Trusting the code. |
| Reserved: keyframes (every parameter is a plain number), LUT import, curves / colour wheel / mask, auto adjust. | Scope; the schema leaves the door open. | Building them half. |

### The pool

| Decision | Why | What we rejected |
| --- | --- | --- |
| One kernel selector (`readyVideoPool`) answers "what media is ready" for the Studio, the context menu and the Library guard. | One definition of ready. | Per-consumer predicates. |
| Piled cards are included. | A pile is a layout fact, not a media fact. | Excluding piles. |
| Audio and images ride the pool with `meta.kind`; tags and categories ride the meta. | The Studio's timelines take image and audio clips; its Media search finds tags. | A pool per kind. |
| `studio.poolChanged` carries ids only, throttled 100 ms per canvas and announced on every switch; only the graph index emits it. | An event must never carry media; a drag replaces the nodes array every frame; one announcer keeps the Studio and the back-fill in step. | Payloads with handles; per-change events; plugins emitting it. |

## Rules that must hold

- **I11 (the media plane):** bytes are written once and referenced by key / handle everywhere; one object URL per key per session; disk media streams through the asset protocol and is never `fetch()`ed whole for display; events and commands carry handles, never Blobs; switching tabs performs zero media re-reads and zero re-probes. `tests/mediaPlane.test.ts` and `system.snapshot.media` are the gates.
- **I9:** per surface at most one hover `<video>`, one preview, one fullscreen; a bounded ingest queue; the colour tier / level of detail enters below 0.25 and leaves above 0.32 of the SETTLED zoom; a card's hover video starts only after the 150 ms hover intent (never mid-gesture) and is revealed on its first decoded frame; every `<video>` mount site reports to the slot registry.
- **I16:** trim, speed and the grade are `node.data` parameters; stored bytes never change; graded pictures are an in-memory LRU, never the blob store.
- **I17:** one decoder and one WebGL renderer app-wide while previewing (the Inspector, fullscreen and the grade share the single video slot); the named exceptions are a brief hover decoder and the Studio preview's two decoders during a transition; `stats().gradeContexts` reads 1.
- **I18:** every value control dispatches a schema'd, agent-visible command (`trim.set`, `speed.set`, `adjust.*`, `py.setAudioProps`, `media.screenshot`, `media.fullscreen`); the Inspector's playback choice is written through `settings.set`.
- **I19:** one drag = one snapshot; `onInput` is a no-snapshot live override, `onCommit` is the command.
- **I20:** a malformed stored grade renders as identity; the bytes are preserved.
- **Readiness is a fact:** "is this media usable?" is `isMediaReady` (or `isMediaSettled` / `isReady*`); no code compares or writes a status word in node data.
- **C12:** a dropped file's card is born through `addAssetPlaceholders` / `createNode("asset")` with its kind from its name and `needsProbe: true`; never hand-build a placeholder.
- **C13:** posters (and their thumbnails) are shared; deleting a canvas never deletes them; any future collector ref-counts across canvas, Library, prompts and Studio first.
- **C14:** ephemeral browser files die on reload; handles tolerate a dead path (the picture renders, playback warns); the open sweep settles an unread session file as gone.
- **C24:** events carry handles not Blobs; no `fetch()` of whole media for display; the URL cache is the only URL minter for blob-store keys and the media service counts the rest.
- **C25:** object URLs are never revoked by design; instrument the size; a collector is a measured decision.
- **The card rule:** a node component renders media only through `CardMedia` / `CardPicture` / `CardWave` (`tests/cardMedia.characterization.test.ts`); a card resolves a clip URL only inside `CardMedia`'s live layer; `usePosterUrl(` is never called by a card.
- **The writer rule:** every card picture is written through `storePicture`; `primePosterUrl(` elsewhere is a reasoned whitelist row (clip bytes) in `tests/pictureWriters.characterization.test.ts`.
- **The scheduler rule:** a component that wants derived media declares a need (`usePicture` / `usePeaks`) and never starts async media work in its own effect; a new heavy media phase is a scheduler job kind with a lane and a span.
- **The waveform rule:** a canvas card or a Media tile always passes `allowInPageDecode: false` and never resolves its clip's URL for a waveform; `decodePeaksInPage` / `decodePeaksFromBytes` are imported by the peaks job alone (`tests/media.peaks.test.ts`).
- **The playback rule:** a playhead is a clock (`clocks.inspector` / `transport` / `hover`); nothing writes a store per frame; the one loop over a playing element is `attachPlaybackLoop`; a React component takes at most `useClockEvery(clock, 0.25)`.
- **Idle means idle:** with nothing playing, no gesture and an empty queue, no frame is requested, no flush runs, no React commit happens and no store is written (`tests/media.idle.test.ts`).
- Changing the colour maths in `bake.ts` is ask-first (`tests/grade.bake.test.ts` pins it).
- `studio.poolChanged` is emitted by the graph index only; a plugin re-reads `ctx.media.pool()` on it.
- The hover `<video>` on a card stays the raw clip; only the picture is graded.
- A new byte duplication (a new derived cache included) is a row in this chapter's Decisions table.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/kernel/protocol/media.ts](../../src/kernel/protocol/media.ts) | `MediaHandleSchema`, `MediaMetaSchema`, `handleId` |
| [src/kernel/protocol/nodeUi.ts](../../src/kernel/protocol/nodeUi.ts) | `MediaUiSchema` — a manifest's `ui.media` |
| [src/kernel/media/urlCache.ts](../../src/kernel/media/urlCache.ts) | the URL cache: `get`, `getMany`, `peek`, `prime`, `registerForeign`, `releaseForeign`, `stats`; `media.urlMinted` / `media.urlReplaced` |
| [src/kernel/media/probeCache.ts](../../src/kernel/media/probeCache.ts) | `probeCacheKey`, `canonicalPath`, `contentPosterKey`, `createProbeCache`; `media.probeCached` |
| [src/kernel/media/videoSlots.ts](../../src/kernel/media/videoSlots.ts) | `acquireVideoSlot`, `videoSlotStats` |
| [src/kernel/media/pool.ts](../../src/kernel/media/pool.ts) | `isMediaSettled`, `isMediaReady`, `isReadyVideo`, `isReadyAudio`, `isReadyImage`, `handleOf`, `readyVideoPool`, `poolIds` |
| [src/kernel/media/pictureKeys.ts](../../src/kernel/media/pictureKeys.ts) | `THUMB_PREFIX`, `PEAKS_PREFIX`, `thumbKeyOf`, `pictureSourceKey`, `peaksKeyOf` |
| [src/kernel/media/scheduler.ts](../../src/kernel/media/scheduler.ts) | `createMediaScheduler`, `PRIORITY`, `LANE_LIMITS`, `JobSpec` / `JobHandler` / `JobResult`, `SPAN_MIN_MS` |
| [src/kernel/media/playClock.ts](../../src/kernel/media/playClock.ts) | `createPlayClock`, `clocks`, `ClockDriver`, `ClockEvent`, `mapClock`, `clockBucket` |
| [src/kernel/media/mediaService.ts](../../src/kernel/media/mediaService.ts) | `mediaService.url / posterUrl / meta / pool / stats`, `MediaStats`, `emptySchedulerStats`, `mediaQueueTotals`, `describeMediaQueue` |
| [src/media/mediaWiring.ts](../../src/media/mediaWiring.ts) | the injections into the kernel; `mediaScheduler`, `schedulerDeps`, `appSchedulerEnv`, `browserRaf`, `browserIdle`; `armMediaJobs`, `staleOnUrlReplaced` |
| [src/media/tiers.ts](../../src/media/tiers.ts) | `pictureTier`, `isLowZoom`, `pixelScale`, `thumbSize`, `THUMB_EDGE`, `THUMB_QUALITY`, `THUMB_TYPE`, `COLOR_ENTER_ZOOM` / `COLOR_LEAVE_ZOOM`, `POSTER_ENTER` / `POSTER_LEAVE` |
| [src/media/pictures.ts](../../src/media/pictures.ts) | `storePicture`, `storeThumb`, `createPictureWriter`, `pictureOwner` |
| [src/media/thumbs/](../../src/media/thumbs/) | `thumbIndex.ts` (the session index), `encodeThumb.ts` (the worker pool + main-thread fallback, `MediaJobError`), `thumb.worker.ts` |
| [src/media/jobs/pictureJobs.ts](../../src/media/jobs/pictureJobs.ts) | `picture` and `makeThumb` handlers, `pictureJobKey`, `makeThumbJobKey`, `gradedJobPrefix`, `pictureDependentKeys`, `createUrlBatcher` |
| [src/media/jobs/gradedJob.ts](../../src/media/jobs/gradedJob.ts) | the `graded` handler, `gradedJobKey` |
| [src/media/jobs/repairJob.ts](../../src/media/jobs/repairJob.ts) | the `posterRepair` handler, `posterRepairJob` |
| [src/media/jobs/filePictureJob.ts](../../src/media/jobs/filePictureJob.ts), [src/media/filePictureKey.ts](../../src/media/filePictureKey.ts) | the `filePicture` handler; `filePictureKey(path)` |
| [src/media/jobs/peaksJob.ts](../../src/media/jobs/peaksJob.ts) | the `peaks` handler and its three makers, `peaksJob`, `peaksJobKey`, `refreshPeaksOf`, `retryDeferredPeaks`, `peaksStats`, `PEAKS_RECORD_TYPE` |
| [src/media/jobs/backfill.ts](../../src/media/jobs/backfill.ts) | `createThumbBackfill`, `backfillSources` |
| [src/media/card/](../../src/media/card/) | `cardMediaOf.ts` (`cardMediaOf`, `cardMediaFrom`, `withSourceFallback`, `CARD_FALLBACK_COLOR`), `CardPicture.tsx` (`useCardPicture`, `CardPictureView`, `CardPicture`, `CardPictureImg`, `wasDecoded`), `CardMedia.tsx`, `CardWave.tsx`, `usePicture.ts` (`usePicture`, `usePeaks`, `useNeeds`, `peekPictureUrl`), `swap.ts`, `hoverIntent.ts`, `cardHover.ts`, `cardPriority.ts` |
| [src/canvas/settledZoom.ts](../../src/canvas/settledZoom.ts) | `createSettledView`, `settledView`, `useSettledZoom`, `useSettledView` |
| [src/canvas/cardVisibility.ts](../../src/canvas/cardVisibility.ts) | `classifyCards`, `cardVisibility`, `useCardVisibility` |
| [src/shell/uiScale.ts](../../src/shell/uiScale.ts) | `useUiScale`, `uiScaleInfo` (the UI scale's mode for `pixelScale`) |
| [src/media/probe.ts](../../src/media/probe.ts) | `probeAndPoster`, `posterSize`, `POSTER_MAX`, `POSTER_QUALITY` |
| [src/media/ingestQueue.ts](../../src/media/ingestQueue.ts) | `IngestQueue` — the bounded probe pool |
| [src/state/controller.ts](../../src/state/controller.ts) | `ingestFiles`, `enqueueProbe`, `sweepUnprobed`, `SESSION_FILE_GONE`, `probeDeps`, `ingestStats` |
| [src/state/settleBatch.ts](../../src/state/settleBatch.ts) | `createSettleBatch` — one settle per canvas per frame |
| [src/media/gridPlace.ts](../../src/media/gridPlace.ts) | where N dropped files land (`GRID_COLS`, `CELL_W`, `CELL_H`) |
| [src/media/ensurePoster.ts](../../src/media/ensurePoster.ts) | `posterDecodes`, `proveVideoPoster` |
| [src/media/repairPoster.ts](../../src/media/repairPoster.ts) | `repairVideoPoster`, `createPosterSweep`, `armPosterRepair`, `POSTER_SWEEP_OWNER` |
| [src/media/posterUrls.ts](../../src/media/posterUrls.ts) | `usePosterUrl`, `getPosterUrl`, `peekPosterUrl`, `primePosterUrl` |
| [src/media/useMediaUrl.ts](../../src/media/useMediaUrl.ts) | `useMediaUrl(handle)` |
| [src/media/useVideoSlot.ts](../../src/media/useVideoSlot.ts) | `useVideoSlot(surface, active)` |
| [src/media/MediaView.tsx](../../src/media/MediaView.tsx) | the one preview box |
| [src/media/AudioView.tsx](../../src/media/AudioView.tsx) | the sound stage, `drawWave` |
| [src/media/playbackLoop.ts](../../src/media/playbackLoop.ts) | `attachPlaybackLoop`, `pauseWhileHidden`, `browserFrames` |
| [src/media/useClock.ts](../../src/media/useClock.ts) | `useClockEvery`, `useClockDom`, `clockSample` |
| [src/media/inspectorPlayback.ts](../../src/media/inspectorPlayback.ts) | `kernel.inspectorPlayback`: `inspectorAutoPlay`, `useInspectorPlayback` |
| [src/plugins/studio/inspectorSync.ts](../../src/plugins/studio/inspectorSync.ts) | the strip ↔ Inspector event sync: `followInspector`, `askInspectorSeek`, `stripLineClock`, `SYNC_EPS` |
| [src/media/Fullscreen.tsx](../../src/media/Fullscreen.tsx) | the fullscreen viewer (node form + src form) |
| [src/media/fullscreenNav.ts](../../src/media/fullscreenNav.ts) | `fullscreenRing`, `stepFullscreen` — where Left / Right go |
| [src/preview/displayable.ts](../../src/preview/displayable.ts) | `isDisplayable` |
| [src/media/previewVideos.ts](../../src/media/previewVideos.ts) | the mounted preview `<video>` registry for `media.screenshot` |
| [src/media/screenshot.ts](../../src/media/screenshot.ts) | `screenshotNode` |
| [src/media/SizeCtl.tsx](../../src/media/SizeCtl.tsx) | the tile-size slider every media grid shares |
| [src/media/waveform.ts](../../src/media/waveform.ts) | `decodePeaksInPage`, `decodePeaksFromBytes` (private to the peaks job), `isFlatPeaks`, `sizeAllows`, `WAVE_BUCKETS`, `MAX_BYTES`, `MAX_SECONDS` |
| [src/kernel/protocol/worker.ts](../../src/kernel/protocol/worker.ts) | `PYTHON_LIGHT_KINDS`, `PeaksTaskPayloadSchema`, `PeaksResultSchema` — the worker's `peaks` wire |
| [src/media/editSchema.ts](../../src/media/editSchema.ts) | `SpeedSchema`, `TrimSchema`, `clipDuration`, `effectiveTrim`, `effectiveSpeed`, `isWholeClip` |
| [src/inspector/liveEdit.ts](../../src/inspector/liveEdit.ts) | `useLiveEdit`, `liveEditOf` |
| [src/commands/defs/inspector.ts](../../src/commands/defs/inspector.ts) | `trim.set`, `speed.set`, `media.screenshot`, `media.fullscreen`, `media.exitFullscreen` |
| [src/media/grade/schema.ts](../../src/media/grade/schema.ts) | `AdjustSchema`, `AdjustPatchSchema`, `PARAMS`, `HSL_PARAMS`, `adjustOf`, `isEffective`, `adjustKey`, `adjustHash` |
| [src/media/grade/bake.ts](../../src/media/grade/bake.ts) | `gradePixel`, `bakeLut`, `identityLut`, `lutToRgba8`, `LUT_SIZE` |
| [src/media/grade/lutCache.ts](../../src/media/grade/lutCache.ts) | the eight-entry LUT LRU |
| [src/media/grade/shaders.ts](../../src/media/grade/shaders.ts) | the vertex shader, the LUT pass, the spatial pass |
| [src/media/grade/renderer.ts](../../src/media/grade/renderer.ts) | `GradeRenderer`, `getGradeRenderer`, `crossOriginFor`, `fitSize`, `MAX_EDGE` |
| [src/media/grade/useGradeOverlay.ts](../../src/media/grade/useGradeOverlay.ts) | the lease + frame loop inside `MediaView` |
| [src/media/grade/thumbs.ts](../../src/media/grade/thumbs.ts) | the graded-picture LRU: `createThumbCache`, `renderGradedUrl`, `putGraded`, `pinGradedPoster`, `onGradedEvicted`, `THUMB_MAX`, `GRADE_EDGE` |
| [src/media/grade/gradeStats.ts](../../src/media/grade/gradeStats.ts) | `gradeBakeMs`, `gradeFrameMs`, `gradedPosters`, `gradeContexts` |
| [src/media/grade/exportGraph.ts](../../src/media/grade/exportGraph.ts) | the export contract: the LUT + the ffmpeg-mapped spatial passes |
| [src/commands/defs/adjust.ts](../../src/commands/defs/adjust.ts) | `adjust.set / reset / setEnabled / copy / paste` |
| [src/inspector/nodeEdits.ts](../../src/inspector/nodeEdits.ts) | the command bodies: `setTrim`, `setSpeed`, `setAdjust`, `resetAdjust`, `copyAdjust`, `pasteAdjust` |
| [src/inspector/grade/](../../src/inspector/grade/) | `BasicTab`, `HslTab`, `eyedropper.ts`, `useGrade` |
| [src/inspector/sections/adjust.tsx](../../src/inspector/sections/adjust.tsx) | the Adjust section's header (bypass, tabs, copy / paste / reset) |
| [src/inspector/sections/speed.tsx](../../src/inspector/sections/speed.tsx) | the speed slider |
| [src/kernel/registry/inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) | `mediaTypeOf`, `sectionApplies`, `previewFor` |
| [src/plugins/python-models/transcript.ts](../../src/plugins/python-models/transcript.ts) | `mirrorMedia`, `MIRRORED_FIELDS` |
| [src/plugins/studio/timeline/draw.ts](../../src/plugins/studio/timeline/draw.ts) | the compositor's `gradedSource` through the leased renderer |
| [src/state/canvasIndex.ts](../../src/state/canvasIndex.ts) | the graph index — the one `studio.poolChanged` announcer |
| [src/plugins/processes/ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx) | the Media card that shows `mediaService.stats()` |
| [docs/handbook/media-plane.md](../handbook/media-plane.md) | the handbook page on handles, caches, slots, the scheduler, the card media layer and the golden rules |
| [docs/handbook/color-pipeline.md](../handbook/color-pipeline.md) | the handbook page on the grade: the maths in order, the LUT, the lease, the commands |
| [tests/mediaPlane.test.ts](../../tests/mediaPlane.test.ts) | the URL cache, the tab-switch loop, the probe cache, video slots, the pool, the instruments |
| [tests/media.tiers.test.ts](../../tests/media.tiers.test.ts), [tests/media.pictureKeys.test.ts](../../tests/media.pictureKeys.test.ts), [tests/media.pictures.test.ts](../../tests/media.pictures.test.ts), [tests/pictureWriters.characterization.test.ts](../../tests/pictureWriters.characterization.test.ts) | the tier table, the keys, the one writer, the writer whitelist |
| [tests/media.scheduler.test.ts](../../tests/media.scheduler.test.ts), [tests/media.wiring.test.ts](../../tests/media.wiring.test.ts), [tests/media.idle.test.ts](../../tests/media.idle.test.ts) | the queue rules, the app wiring (busy, idle, fallbacks), idle means idle |
| [tests/media.cardMediaOf.test.ts](../../tests/media.cardMediaOf.test.ts), [tests/media.cardComponents.test.ts](../../tests/media.cardComponents.test.ts), [tests/cardMedia.characterization.test.ts](../../tests/cardMedia.characterization.test.ts), [tests/media.swap.test.ts](../../tests/media.swap.test.ts), [tests/media.hoverIntent.test.ts](../../tests/media.hoverIntent.test.ts) | the card media layer and its grep gate |
| [tests/media.peaks.test.ts](../../tests/media.peaks.test.ts), [tests/media.repair.test.ts](../../tests/media.repair.test.ts) | the peaks job order and its greps; the keys-only sweep and the repair |
| [tests/media.playClock.test.ts](../../tests/media.playClock.test.ts), [tests/media.loops.test.ts](../../tests/media.loops.test.ts), [tests/playback.characterization.test.ts](../../tests/playback.characterization.test.ts) | the clocks, the loops, the playback pins |
| [tests/grade.bake.test.ts](../../tests/grade.bake.test.ts) | the reference tests for the colour maths |
| [tests/grade.thumbs.test.ts](../../tests/grade.thumbs.test.ts), [tests/grade.renderer.smoke.test.ts](../../tests/grade.renderer.smoke.test.ts), [tests/grade.tabs.test.ts](../../tests/grade.tabs.test.ts), [tests/grade.schema.test.ts](../../tests/grade.schema.test.ts), [tests/grade.commands.test.ts](../../tests/grade.commands.test.ts) | the LRU with pins, the GL smoke (skipped headless), the no-hand-ranges grep, the schema, the commands |
| [tests/fp2.posters.test.ts](../../tests/fp2.posters.test.ts), [tests/audioMedia.test.ts](../../tests/audioMedia.test.ts), [tests/inspector.commands.test.ts](../../tests/inspector.commands.test.ts) | poster size and quality, sound as media and readiness, the gesture contract |

## Things that trip people up

- **Passing a Blob in an event or a command.** The hub's payload guard throws in development. Store the bytes once, pass `{ src: "blob", key }`.
- **Writing a picture with `setPoster` + `primePosterUrl`.** The characterization test fails, and the card never gets a thumbnail. Call `storePicture`.
- **Putting `<img>`, `<video>` or a URL hook in a card.** The card media layer owns them; the grep gate fails. Describe the media in the manifest's `ui.media` and render `CardMedia`.
- **Starting media work in a `useEffect`.** Declare a need (`usePicture` / `usePeaks`); the scheduler orders it, holds it during gestures and batches its result per frame.
- **Using a bare node id as an owner off the canvas.** The hidden canvas keeps its cards' needs; your `declare` would replace them. Use `<surface>:<id>:<useId()>`.
- **Feeding the canvas's hover intent from another tab.** It would make the hidden canvas card play. Pass a controlled `hovered`.
- **Minting your own object URL for a blob-store key.** Use `useMediaUrl` / `mediaService.url`, or a picture need. If you must mint (a scratch element), `registerForeign` it and `releaseForeign` when done, or the Media card lies.
- **Revoking a URL "to be tidy".** A card somewhere still holds it. The cache never revokes; only `prime(replace)` and scratch owners do.
- **Mounting a `<video>` without `useVideoSlot`.** `tests/mediaPlane.test.ts` reads the sources and fails; `activeVideoSlots` stops being trustworthy.
- **Making `MediaView` yield to a hover.** It would restart the clip every time the mouse crossed a card. It yields to the fullscreen viewer and to a hidden canvas — nothing else.
- **Expecting the 1280 poster on a card.** A card shows its 480 px thumbnail until it is drawn larger than 720 device pixels. On the first open of a canvas whose thumbnails were never made, visible cards show their colour for a moment while the back-fill makes them.
- **Expecting a tier change during a pinch.** The tier reads the settled zoom; it changes when the gesture ends.
- **Comparing a status word to decide readiness.** There is none. Use `isMediaReady` / `isReady*`; a card born from a drop is not ready until its probe settles (`needsProbe`).
- **Reading the playhead from a store.** The Inspector's time is `clocks.inspector.get().t`; the Studio's is `livePlayhead()`. Draw per frame with `useClockDom`; take `useClockEvery(clock, 0.25)` at most in React.
- **A surface that lost the clock.** A newer driver took `clocks.inspector` (the Library pane opened a clip): the older box's video pauses on its next tick and drives nothing until it remounts.
- **Writing the store on `onInput`.** That is a snapshot per pointer move — or, with a snapshot at commit, an undo that does nothing. `onInput` → `useLiveEdit.setLive`, `onCommit` → the command.
- **Reading the live override in a card.** Cards re-render on commits only; the override is for the preview.
- **Creating a second WebGL context** (a canvas per card, a hover overlay). `gradeContexts` must read 1; lease `getGradeRenderer()`, or declare a `graded` need.
- **Grading a picture into the blob store.** I16: graded pictures are memory only; the stored bytes never change.
- **Changing the maths in `bake.ts` casually.** The preview and the export share the LUT; the reference tests pin it; ask first.
- **Emitting `studio.poolChanged` from a plugin.** The graph index emits it; plugins listen and re-read `ctx.media.pool()`.
- **Checking `node.type === "asset"` to find media.** Use `mediaTypeOf(node)` / `cardMediaOf(node)`; a plugin's media node type joins for free, and an Audio card answers `audio`.
- **Applying the grade to sound.** `dataTypes: ["media"]` excludes `audio` on purpose.
- **Decoding a waveform on a card.** A card's need passes `allowInPageDecode: false` and draws a dotted line until the waveform exists; only the Inspector, the Studio timeline and the Library pane may decode, once, and the answer is stored.
- **A dotted waveform that never fills in.** On a disk file it fills in when the Python worker says hello (or on the first inspect); on a blob clip, inspect it once. Read the HUD's `peaks` cell.
- **Guessing a screenshot time.** `media.screenshot` takes the mounted preview's frame or says `NOT_READY`; open the clip first.
- **Expecting a re-drop to probe.** It hits the probe cache and touches no decoder; a file rewritten in place with the same size and mtime keeps its old facts until it is re-saved.
- **A poster that seems "missing" after a partial reset.** The keys-only sweep on canvas open repairs it in idle time; a card that fails to draw asks for the same repair; a Library item offers Retry; Settings → Library hygiene regenerates pictures.
- **`media q` stuck above 0 while a timeline plays.** Playback counts as busy: heavy jobs wait for the pause.

## Terms for the glossary

- **media plane** — the rules and modules that move media around the app as handles, never bytes
- **MediaHandle** — `{ src: "blob" | "file" | "ephemeral", … }`: where bytes live, never the bytes
- **MediaMeta** — the facts beside a handle: kind, duration, size, average colour, poster key, hash, tags
- **handleId** — `<src>:<locator>`, the stable map key of a handle
- **blob store** — the one IndexedDB store of raw bytes under opaque keys
- **readiness facts** — a handle, no `needsProbe`, not `unreadable`: what `isMediaReady` checks; never a status word
- **poster** — the 1280 px JPEG still of a clip or image; the source of every smaller picture
- **thumbnail (`thumb:`)** — the 480 px WebP copy of a poster or an image's bytes that every normal card shows
- **source key** — the blob key of the 1280 picture a thumbnail is made from
- **picture tier** — colour, thumbnail or poster: which picture a card shows, chosen by `pictureTier`
- **settled zoom** — the canvas zoom published only when no gesture runs
- **storePicture** — the one picture writer: bytes, URL, thumbnail, index, invalidation
- **thumb index** — the session's in-memory set of every `thumb:` key, from one key-only listing
- **media scheduler** — the one prioritised, bounded, cancellable queue for derived media
- **need / owner** — a job a component declares, and the name it declares it under
- **lane** — a class of scheduler work with its own concurrency limit
- **busy** — a gesture or the transport playing: heavy media jobs wait
- **frame flush** — the scheduler's one rAF callback per frame that delivers results
- **back-fill** — the idle-time job that makes an open canvas's missing thumbnails, cards in view first
- **card media layer** — `cardMediaOf`, `CardPicture`, `CardMedia`, `CardWave`: the only way a card draws media
- **decode before swap** — a new picture replaces the shown one only after it decoded
- **hover intent** — 150 ms over a card after a real pointer move, never during a gesture
- **probe** — learning a file's facts and drawing its poster and thumbnail with an offscreen decoder inside the webview
- **ingest queue** — the pool that runs at most two probes at once
- **probe cache** — `path + size + mtime → { meta, posterKey }`, so a re-drop never decodes
- **content-keyed poster** — `poster:h:<hash>`: one poster record per file, shared by every card of it
- **poster repair** — the scheduler job that remakes a video's poster from its first frame, once per poster key
- **object URL** — a `blob:` URL the browser mints for in-memory bytes
- **URL cache** — one object URL per blob key per session, never revoked
- **foreign URL** — an object URL minted outside the cache that registers itself to be counted
- **video slot** — one mounted decoder; every `<video>` / `<audio>` reports one
- **MediaView** — the one preview box for the Inspector, the fullscreen viewer and the Library pane
- **yield** — a preview box showing its poster instead of a `<video>` because another surface needs the decoder
- **play clock** — a playhead as a plain signal with one driver: `clocks.inspector`, `transport`, `hover`
- **driver** — the one surface allowed to move a clock; the newest wins
- **AudioView** — the sound stage MediaView renders for an audio card
- **peaks record** — a waveform persisted as `peaks:<mediaKey>`, 640 values, 2.5 KB
- **DEFERRED** — a card's waveform answer before the waveform exists: a dotted line
- **live edit** — a slider's value during a drag, held in `useLiveEdit`, never the store
- **trim** — the playable window `{ inSec, outSec }` of a clip; absent = whole clip
- **grade / adjust** — the colour numbers on a node, shaped by `AdjustSchema`; 0 = as shot
- **bypass** — the `enabled` flag that keeps a grade's values and applies none of them
- **LUT** — a 33³ colour look-up table; one LUT = one grade
- **bake** — sampling the colour chain onto the LUT grid
- **grade renderer** — the one WebGL2 canvas that paints media through a LUT
- **lease** — holding the grade renderer through `claim` / `release`; the newest claim wins
- **spatial pass** — the second shader pass for effects that need neighbouring pixels or their place in the frame (sharpen, clarity, vignette, particles, feather)
- **graded picture** — a card's tier picture rendered through its grade, kept as an in-memory object URL
- **pin** — a mounted card holding its graded key so the LRU never evicts it
- **media pool** — the ready media of the open canvas as handles + facts (`readyVideoPool`)
- **sound as media** — an audio card is media: `mediaTypeOf` answers `audio`, the pool lists it, sequences take it
- **average colour** — one colour per media from the probe; the colour tier and the fallback when a picture cannot be shown
- **preview = export by construction** — the preview draws the LUT the export applies, so they cannot drift
- **idle means idle** — nothing playing, no gesture, an empty queue: no frame, no flush, no commit, no store write
