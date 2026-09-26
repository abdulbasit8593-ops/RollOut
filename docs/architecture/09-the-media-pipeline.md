# 9. The media pipeline: ingest, probe, posters, URLs, playback, waveforms and the colour grade

## Purpose

This part is everything that happens to a picture, a clip or a sound between the moment it enters the app and the moment it is on the screen. It answers five questions: where do the bytes live, how does a card get its picture, how does a `<video>` get something to play, who is allowed to decode at any moment, and how can a clip be trimmed, sped up and colour-graded without ever changing the file.

The goal is the owner's first requirement: **nothing may lag**. A canvas of hundreds of clips must open, scroll and switch tabs as if the clips were plain rectangles. A drag on a slider must move the preview at frame rate and cost one undo step. A colour grade must look in the preview exactly as it will look in the export. And the machine has a small number of hardware video decoders, so the app may never open more than a handful of `<video>` elements at once.

We achieve this with one idea repeated everywhere: **move handles, not bytes**. A *handle* is a small JSON record that says where bytes live (a blob-store key, a disk path or a session URL); the bytes themselves are written exactly once and never copied between features. A *poster* (one still frame at 1280 px) stands in for a clip everywhere a `<video>` is not strictly needed. One session-long cache turns a blob key into an object URL exactly once. One registry counts every mounted decoder. One preview box (`MediaView`) plays media for the Inspector, the fullscreen viewer and the Library, and yields when another surface needs the decoder. Trim, speed and the colour grade are *parameters on the node* — the stored bytes never change — and the grade is baked into one look-up table that the preview and the export both apply. Every number the pipeline cares about is readable on the Processes tab's Media card, so the rules are checkable, not just intended.

## Words you need

| Term | Meaning |
| --- | --- |
| Media plane | The set of rules and modules that move media around the app without moving bytes. |
| Blob store | The one IndexedDB store of raw bytes (`getStorage().setPoster(key, blob)` / `getPoster(key)`); it holds every generated clip, image, poster and screenshot under an opaque key. |
| Handle (`MediaHandle`) | A small record that names where bytes live: `{ src: "blob", key }`, `{ src: "file", path }` or `{ src: "ephemeral", url }`. Never the bytes. |
| `MediaMeta` | Facts carried beside a handle: `kind`, `durationSec`, `width`, `height`, `avgColor`, `posterKey`, `contentHash`, `tags`, `categories`. |
| Poster | The JPEG still a card, a pane or the viewer shows in place of (or under) the video. Longest edge 1280 px, quality 0.9. |
| Probe | Learning a file's facts (duration, size, average colour) and drawing its poster with an offscreen `<video>` or `Image`. Runs inside the webview; no ffmpeg. |
| Ingest queue | A tiny pool that runs at most two probes at once and queues the rest. |
| Probe cache | A record per file (`path + size + mtime`) of a past probe's result, so a re-drop never touches a decoder. |
| Object URL | A `blob:` URL the browser mints for in-memory bytes so an `<img>` or `<video>` can load them. |
| URL cache | The kernel map from blob-store key to object URL: one URL per key per session, never revoked. |
| Foreign URL | An object URL minted outside the URL cache that registers itself so the media statistics still count it. |
| Video slot | One mounted decoder (a `<video>` or `<audio>` element, on screen or offscreen). Every mount reports one; the count is an instrument. |
| Decoder | The hardware or software unit that turns compressed video into frames. The machine has few; this is why slots are counted. |
| `MediaView` | The one preview box. It shows the real bytes of a node (the full image, the real clip) for the Inspector, the fullscreen viewer and the Library's preview pane. |
| Yield | When `MediaView` is told another surface needs the decoder, it shows the poster instead of a `<video>` and gives up its grade lease. |
| Live edit | The value of a slider while it is being dragged. It lives in `useLiveEdit`, not in the canvas store, so a drag costs no store writes and no undo steps. |
| Trim | The playable window of a clip, `{ inSec, outSec }` in seconds of the original clip. Absent = the whole clip. |
| Grade / adjust | The colour numbers on a node (`node.data.adjust`), shaped by `AdjustSchema`. Every value `0` = "as shot". |
| LUT | A look-up table: a 33 × 33 × 33 grid of colours that answers "what does this input colour become?". One LUT = one grade. |
| Renderer | The one WebGL2 canvas that paints media through a LUT. Surfaces lease it with `claim` / `release`. |
| Lease | Holding the renderer. The newest claim wins; the previous owner goes dark and re-claims when the renderer is free. |
| Graded thumbnail | A card's poster rendered through its grade, kept as an object URL in memory only. |
| Waveform / peaks | 640 numbers (0…1) that summarise a clip's loudness over time, drawn as bars. |
| Media pool | The list of ready media on the open canvas (videos, audio, images) as handles + facts; what the Studio's Media pane reads. |
| Sound as media | The rule that an audio card is a media card: `mediaTypeOf` answers `audio`, the pool lists it, `MediaView` shows an `AudioView` for it. |
| Average colour (`avgColor`) | One CSS colour per media, computed at probe time; the flat rectangle a card becomes when zoomed out or when its picture fails to decode. |

## How it works

### The shape of the plane

```text
                                   src/kernel/protocol/media.ts
                                   MediaHandle · MediaMeta · handleId
                                              │
      ┌───────────────────────────────────────┼─────────────────────────────────┐
      │ src/kernel/media/ (no DOM, no Tauri)  │                                 │
      │  urlCache      key → object URL, once per session, never revoked        │
      │  probeCache    path|size|mtime → { meta, posterKey }  (kernel database) │
      │  videoSlots    every mounted decoder counts                             │
      │  pool          readyVideoPool(nodes) → handles + facts                  │
      │  mediaService  url(h) · posterUrl(h) · meta(h) · pool() · stats()       │
      └───────────────────────────────────────┬─────────────────────────────────┘
                                              │ injected by src/media/mediaWiring.ts
                                              │ (readBlob = the blob store, fileUrl = the asset protocol,
                                              │  poolNodes = the canvas store, gradeStats = the grade folder)
      ┌───────────────────────────────────────┼─────────────────────────────────┐
      │ src/media/ (the DOM half)             │                                 │
      │  probe.ts + ingestQueue.ts   facts + posters                            │
      │  ensurePoster.ts / repairPoster.ts / PosterImg   a picture, always      │
      │  posterUrls.ts / useMediaUrl.ts / useVideoSlot.ts   the hooks           │
      │  MediaView.tsx / AudioView.tsx / Fullscreen.tsx   the preview surfaces  │
      │  waveform.ts   peaks per media URL                                      │
      │  editSchema.ts   trim + speed ranges                                    │
      │  grade/   schema → bake → LUT → the one renderer → overlay + thumbs     │
      └─────────────────────────────────────────────────────────────────────────┘
```

The kernel half may import neither `src/storage/` nor `src/platform/`, so the two app facts it needs — how to read a blob and how to turn a disk path into a URL — are injected once, at module evaluation, by [mediaWiring.ts](../../src/media/mediaWiring.ts). `posterUrls.ts` imports that wiring, so every consumer of the poster hook is wired for free. The reason: the kernel must stay testable in Node with no DOM, and swappable in tests (`createUrlCache({ readBlob })`, `createProbeCache({ store })`).

### Handles: how every layer refers to bytes

`MediaHandleSchema` in [media.ts](../../src/kernel/protocol/media.ts) is a discriminated union on `src`:

| Handle | Example | Meaning |
| --- | --- | --- |
| `{ src: "blob", key }` | `{ src: "blob", key: "genvid:genvid_abc" }` | bytes in the blob store; the key is opaque and may nest (`poster:genvid:<id>`, `poster:h:<hash>`) — nothing splits a key on `:` |
| `{ src: "file", path }` | `{ src: "file", path: "C:\\clips\\a.mp4" }` | a file on disk; plays through the Tauri asset protocol (`convertFileSrc`), never read into memory for display |
| `{ src: "ephemeral", url }` | `{ src: "ephemeral", url: "blob:http://…" }` | a browser-mode session URL; it dies on reload, so it is never persisted |

`handleId(h)` = `<src>:<locator>` is the stable map key. `MediaMeta` travels beside a handle, never inside it — the handle says *where*, the meta says *what*. A disk path is canonicalised (forward slashes, lower-cased drive letter — `canonicalPath`) so one file has one identity.

The service ([mediaService.ts](../../src/kernel/media/mediaService.ts)) is the one door for plugins and agents:

```ts
await mediaService.url(h);        // blob → the cached object URL · file → fileUrl(path) · ephemeral → the url
await mediaService.posterUrl(h);  // poster:* keys as-is · poster:<key> for stored clips · the probe cache for files
await mediaService.meta(h);       // facts from the probe cache (files); null when never probed
mediaService.pool();              // every READY video / audio / image of the open canvas
mediaService.stats();             // the instruments (below)
```

### Ingest: the life of a dropped file

```text
OS drop / Import picker
  → platform.listenForOsFileDrops → controller.ingestFiles(files, origin)
  → filterMedia (non-media files → one toast) · ingest.dropped event
  → canvasStore.addAssetPlaceholders   cards appear INSTANTLY in an 8-column grid (gridPlace.ts)
  → workPending(+n)                    the shell's busy counter
  → enqueueProbe(created)              one kernel run "ingest.probe" per file (visible in Processes)
       IngestQueue(2): two probes at a time, the rest wait
       ├─ hydrateAsset(nodeId, { kind })        the placeholder's kind is corrected first (C12)
       ├─ identify(file)                        ephemeral → null (never cached); browser File → size + lastModified;
       │                                        disk path → ONE stat() inside the job
       ├─ probeCache.lookup(path, size, mtime)  HIT and its shared poster still exists →
       │                                          hydrate from { meta, posterKey } — no <video> created
       │                                          ("cache hit … — no decoder touched" at debug level)
       │                                        stale hit (poster gone) → forget it, probe again
       ├─ probing.get(cacheKey)                 two nodes of ONE file dropped together share ONE decode
       ├─ probeAndPoster(src, kind)             an offscreen <video> (slot "probe") or Image
       ├─ setPoster(posterKey, jpeg)            posterKey = poster:h:<hash> (content-keyed) or poster:<nodeId>
       ├─ primePosterUrl(posterKey, jpeg)       the URL cache learns the URL with no store read
       ├─ probeCache.remember(...)              so the next drop of this file probes nothing
       └─ hydrateAsset(nodeId, { status: "ready", durationSec, width, height, posterKey, avgColor }, cardSize)
                                                a background patch — never an undo step
  → ingest.probed { nodeId, ok, ms, cached }  · the run → done / failed · workPending(−1)
```

The probe ([probe.ts](../../src/media/probe.ts)) is `probeAndPoster(src, kind)`. For a video it creates a muted offscreen `<video>`, waits for metadata (20 s timeout), seeks to 1 s — or 10 % of a very short clip — and draws the frame. A near-black frame (every channel below 18) on a clip longer than two seconds gets one more try at a quarter of the clip, because many clips fade in from black and a black poster tells the user nothing. The frame is downscaled **step by step** (halving with high-quality smoothing until the next halving would undershoot) to a longest edge of `POSTER_MAX` = 1280 px — never upscaled — and encoded as JPEG at `POSTER_QUALITY` = 0.9. A 1 × 1 draw of the same canvas gives `avgColor`; that readback is guarded, so a tainted canvas (a foreign origin without CORS) costs the colour, never the poster. `crossOriginFor(src)` asks for CORS only off-origin (same-origin, `blob:` and `data:` URLs get nothing). The `finally` removes the `src`, calls `load()` to free the decoder and releases the slot — a cancelled or failed probe never leaks a decoder. An image probe is the same without the seek.

The queue ([ingestQueue.ts](../../src/media/ingestQueue.ts)) is a 47-line pool: `enqueue(task)`, a `pump()` that runs while `running < concurrency`, and `onPending`. Two instances exist — the controller's canvas queue and the Library plugin's poster queue — so up to four probe decoders can be in flight beside the on-screen ones.

The probe cache ([probeCache.ts](../../src/kernel/media/probeCache.ts)) keys on `hashString(canonicalPath|size|mtime)` (cyrb53, a fast non-cryptographic hash) and stores `{ meta, posterKey, cachedAt }` in the kernel database. Posters of dropped files are **content-keyed** (`poster:h:<hash>`), so every node of the same file shares one poster record and one URL. `meta(fileHandle)` answers across sessions through a persisted path index. Two caveats are by design: a file rewritten in place with the same length and a preserved mtime serves the old facts until it is re-saved, and a symlink is a second path with its own record.

### Posters that always exist

Three modules guarantee that a card never shows the browser's broken-image glyph:

- **Proving a generated clip's poster** ([ensurePoster.ts](../../src/media/ensurePoster.ts)). A provider's thumbnail is best-effort: it can be empty or undecodable. `proveVideoPoster(poster, clipUrl)` decodes the provider's bytes with `createImageBitmap`; when that fails it runs the same `probeAndPoster` a dropped file gets on the clip's first frame; only then is the poster stored. The result says where the picture came from (`"provider" | "decoded" | "empty"` — `empty` only headless). The generation kit calls it with `mediaService.url({ src: "blob", key: blobKey })`.
- **Repairing a stored poster** ([repairPoster.ts](../../src/media/repairPoster.ts)). `armPosterRepair()` (called once by the app shell) subscribes `sweepVideoPosters` to `canvas.opened`: every ready video card (decided by `mediaTypeOf`, never a type literal) whose stored poster is missing or empty gets `repairVideoPoster(nodeId, blobKey, posterKey)` — decode the first frame, `setPoster`, `primePosterUrl(key, blob, replace = true)` so every mounted consumer re-resolves, and a background patch of `avgColor` / `width` / `height`. One attempt per card per session; concurrent asks share one in-flight job; the Terminal gets a `media` debug line per repair and one info line per sweep.
- **The card picture** ([PosterImg.tsx](../../src/canvas/nodes/PosterImg.tsx)). Every card renders its picture through `PosterImg`: on `onError` it becomes the same flat `avgColor` rectangle the zoomed-out LOD uses (LOD below zoom `0.28`, `LOD_THRESHOLD`), and calls `onFail` — the generated-video card wires that to `repairVideoPoster`. The failed state resets when `src` changes.

The Library's own cards have three states — poster, spinner (a key or a probe in flight) or a **Retry** button (`reprobe` / `posterMissing` in the library store) — and Settings → Library hygiene → Regenerate thumbnails re-probes every video item, because posters are content-keyed and never regenerated on their own.

### The URL cache and its hooks

[urlCache.ts](../../src/kernel/media/urlCache.ts) holds ONE object URL per blob-store key per session, shared by every tab:

- `get(key)` answers from the map (a *hit*), from the *missing* set (a key whose bytes were absent is remembered so a tab switch never re-reads it — also a hit), or reads the blob store once (a *miss*) with concurrent reads sharing one in-flight promise. An unwired cache throws a message that names the fix (`import src/media/mediaWiring.ts`).
- `getMany(keys)` is `get` for a batch: hits, known-missing keys and reads in flight are answered and counted exactly as `get` answers them, and the keys the cache does not know yet are read in ONE store read through the injected `readMany` (`getStorage().getMany`: one readonly transaction; a backend without it reads key by key). Results keep the order of `keys`; a key listed twice is read once.
- A finished read never overwrites a URL that a `prime` registered while it ran: the fresher bytes win.
- `peek(key)` is the synchronous look; `has(key)`.
- `prime(key, blob, replace?)` registers a URL for bytes the caller already holds — no store read. With `replace` it revokes the URL it orphans, clears any in-flight read (a read racing the prime must not overwrite it with the old bytes) and emits `media.urlReplaced { key }` so mounted consumers re-resolve.
- `registerForeign(scope, url, bytes)` / `releaseForeign(scope, url)` count URLs minted elsewhere; release revokes.
- `stats()` = `{ urls, blobBytesEstimate, foreignUrls, hits, misses }`; `media.urlMinted { key, bytes }` fires on the first mint of a key.

**URLs are never revoked on purpose.** A card's `<img>` is re-created every time it leaves LOD, a pile or a tab, and each one needs a stable `src`; revoking on unmount would cost a storage re-read plus a new URL every time. The trade is a few megabytes for zero re-reads — it is why the app feels instant. The exceptions that revoke are `prime(replace)` and the owners of bounded scratch caches.

The foreign minters in the code: `platform.drop` (a browser-mode drop's session URL — it *is* the file's path), `library.browserFile` (a browser-mode Library file), `library.screenshot` (the Library preview's one offscreen scratch `<video>`, replaced and revoked on the next shot) and `grade-thumb` (graded thumbnails, below).

Two hooks wrap the cache for React:

- `usePosterUrl(key)` ([posterUrls.ts](../../src/media/posterUrls.ts)): state scoped to the key (a key change never shows the previous key's URL for a frame), re-resolves on `media.urlReplaced` for its key, and a failed read resolves to `null` — never an unhandled rejection.
- `useMediaUrl(handle)` ([useMediaUrl.ts](../../src/media/useMediaUrl.ts)): the same contract for a whole handle — the handle's identity is its `handleId`, so a new object with the same id does not re-run the effect; blob handles subscribe to `media.urlReplaced`, file and ephemeral handles resolve through `mediaService.url`. This is exactly what `ctx.media.pool()` hands a plugin, and the SDK exposes it as `ctx.media.useUrl` / `BCV.useMediaUrl`.

### Video slots: decoders are the scarce resource

[videoSlots.ts](../../src/kernel/media/videoSlots.ts) is pure bookkeeping: `acquireVideoSlot(surface)` returns an idempotent release; `videoSlotStats()` = `{ active, peak, bySurface }`. Nothing here refuses a slot — the count is the instrument (`activeVideoSlots` / `peakVideoSlots` on the Media card), and the rule it measures is:

> one hover `<video>` per surface, one fullscreen, one preview, two probes.

Every mounted `<video>` or `<audio>` reports through `useVideoSlot(surface, active)` ([useVideoSlot.ts](../../src/media/useVideoSlot.ts)) or `acquireVideoSlot` directly. The live surfaces are `canvas.hover` (the asset, generated-video and transcript cards, only while hovered and not in LOD), `canvas.inspector`, `canvas.fullscreen`, `library.preview`, `library.hover`, `docs.card` and `studio.hover`; the offscreen creators are `probe`, `export` (the Library exporter), `library.screenshot`, `studio.capture` (a freeze frame), `studio.export` and `studio.preview`. `tests/mediaPlane.test.ts` reads the sources and fails when one of these sites stops reporting.

The **one-decoder rule (I17)** says one decoder app-wide while previewing — and names its exceptions:

- A card's hover preview may briefly be a *second* decoder. The Inspector's `MediaView` does not yield to it, because unmounting the preview restarted the clip every time the mouse crossed a card.
- The Studio's timeline preview may hold **two** decoders during a transition (the outgoing and the incoming clip — a crossfade needs both frames) and pre-makes the clips of the next two seconds, at most eight elements live (`LOOKAHEAD_SEC`, `MAX_SLOTS` in `Preview.tsx`). Only the one `Preview` whose `active` prop is true and that claimed the module's driver token ticks the transport; every other mounted `Preview` is a still.

### MediaView: the one preview box

[MediaView.tsx](../../src/media/MediaView.tsx) is the preview for the Inspector (`surface="canvas.inspector"`), the fullscreen viewer's node form and the Library's preview pane (`surface="library.preview"`). It takes a node-like `{ id, type, data }` and decides the kind with `mediaTypeOf` (from the node type's manifest — never a type check). Sound goes to `AudioView`; an image or video goes on:

- The URL comes from `useMediaUrl(handleOf(data))`, the poster from `usePosterUrl(data.posterKey)`.
- `showVideo = kind === "video" && url && !yieldSlot`; the slot is held exactly while `showVideo` (`useVideoSlot(surface, showVideo)`). A yielding box shows the poster `<img>` instead — the Inspector yields to the fullscreen viewer and to a hidden canvas tab (`yieldSlot={fullscreen || !onCanvas}` in the Inspector panel: the canvas stays mounted under every tab, so without this the hidden preview kept decoding and driving the shared playhead behind the Library pane); the Library pane yields to the fullscreen viewer (`yieldSlot={fsOpen}`).
- The `<video>` is keyed by URL, muted by default, plays inline, `crossOrigin` per `crossOriginFor(url)`, and registers itself in [previewVideos.ts](../../src/media/previewVideos.ts) so `media.screenshot` can find "the frame the user is looking at" (the newest registration wins — the fullscreen viewer above the Inspector).
- A `requestAnimationFrame` loop wraps playback at the trim's Out point (or pauses when `loop` is false) and reports the time through `onTime`. The loop reads trim and the reporter through refs, so sixty window changes a second during a drag do not tear it down.
- `usePlayhead.requestSeek(t)` (a click on a trim range, a ruler click on the strip) carries a sequence number, so the same second can be asked twice; a clip that mounts later forgets any pending seek so it never replays the previous clip's.
- Speed and the window apply at once (`playbackRate = speed`; a playhead outside the window jumps to In).
- On `loadedmetadata` an unprobed clip's real length is stamped as `data.mediaDurationSec` through the no-snapshot patch path when `stampDuration` is set (`durationSec` keeps meaning "requested" — a re-run reads it); `onDuration` reports it to owners whose node is not in the canvas store (the Library pane).
- The box is a fixed-aspect area (`width / height`, else 9:16 for video, 3:4 for an image) on a neutral ground with `object-fit: contain`, no radius, no bezel. While the grade overlay paints, the browser's own control bar is off (it is painted *inside* the `<video>`, under the opaque canvas — invisible but clickable): a click on the picture toggles play, the owner's keys transport; the bar returns the moment the grade is off.

The fullscreen viewer ([Fullscreen.tsx](../../src/media/Fullscreen.tsx)) has two forms sharing one overlay: the **node form** (`media.fullscreen { nodeId }` — `MediaView` again, so trim, speed and grade apply; plain Left / Right step through the batch's siblings by `fullscreenNav.ts`, else through every displayable node; Esc, a double-click, the backdrop or the toggle key Shift+F close it) and the **src form** (the Studio's sequence player hands a plain `src` with `loop` / `onEnded`; images wheel-zoom 1–6× toward the cursor, drag to pan, double-click to reset). `isDisplayable` ([displayable.ts](../../src/preview/displayable.ts)) decides what may open: the node carries media by `mediaTypeOf` and, when its data has a `status`, that status is `ready`.

`media.screenshot { nodeId }` ([screenshot.ts](../../src/media/screenshot.ts), key Shift+S = `editor.screenshot`) takes the frame of the **mounted** preview at the clip's native size (PNG), stores it as `shot:<id>`, primes its URL, and places a new image card right of the clip through `placeAssetBeside` — one undo step. Without a mounted preview it is `NOT_READY`; it never guesses a time.

### AudioView: sound has its own stage

[AudioView.tsx](../../src/media/AudioView.tsx) is what `MediaView` renders for a card whose media is sound (an Audio card, an audio asset): a dark stage with the clip's waveform drawn large by `drawWave` (mirrored bars, the played part lit in the accent colour, the part outside the trim dimmed), a playhead readout, a play / pause button, and a click-to-seek on the stage. The `<audio>` element underneath is a decoder like a `<video>` — it reports the same slot, loops inside the trim window at the card's speed, volume and mute, and reports its time to the shared playhead so the strip under the canvas follows it. The stage redraws about twenty times a second (the time state only changes past 0.05 s), not sixty. `drawWave` is exported and shared by the canvas's `AudioTile` (an audio asset's picture) and the Audio card, so every waveform in the app is drawn by one function.

### The waveform module

[waveform.ts](../../src/media/waveform.ts) turns a media URL into `WAVE_BUCKETS` = 640 peaks, once per URL per session:

```text
getPeaks(label, src, durationSec, sizeBytes, path?)
  durationSec > MAX_SECONDS (600) → an empty array at once (no read)
  cache hit / in-flight → share it
  size check BEFORE any download: the caller's hint → stat() for a disk file → a HEAD request → 0
     over MAX_BYTES (400 MB) → remembered as "no waveform", a `waveform` Terminal line, never fetched again
  await idle()                requestIdleCallback (1.5 s timeout) — never in the way of a click or a drag
  bytes: fetch(src) → on failure for a disk file, plugin-fs readFile(path)
  OfflineAudioContext.decodeAudioData → channel 0 → max |sample| per bucket (every 4th sample) → normalised
  failure (no audio track, an undecodable container) → a FLAT line (every bucket 0.06) + a `waveform` line
```

The cache is keyed by the media's **URL**, so the card, the clip and the tile of one file share a single read (three readers pulled a 190 MB file three times over on every selection until the key became the media). `isFlatPeaks` lets a consumer draw "no audio" as a dotted line; `sizeAllows` is the pure gate; `peaksCacheSize` feeds the debug HUD's `peaks` cell; `forgetPeaks(src)` drops a file whose bytes changed. Readers: `AudioView`, `AudioTile`, the Audio card, the Library preview's on-demand waveform, the Studio's Media pane tiles and the timeline editor's clips. Reading whole bytes here is legitimate: it is *byte work* (a decode), not display.

### Trim and speed: parameters, not new files

[editSchema.ts](../../src/media/editSchema.ts) is the single source of truth for the ranges: `SpeedSchema` (0.1× … 8×, default 1, presets 0.5 / 1 / 2 / 4), `TrimFieldsSchema` / `TrimSchema` (`inSec`, `outSec`, at least `MIN_TRIM_SPAN` = 0.05 s apart). The values live on `node.data` (`trim`, `speed`), persist with the canvas, are undoable and copied with the node. `clipDuration` prefers the decoded `mediaDurationSec` over the requested `durationSec`; `effectiveTrim` clamps the stored window into the known duration; `isWholeClip` lets a window that covers the whole clip be stored as *no trim*; `effectiveSpeed` defaults to 1.

The gesture contract (**I19: one drag = one snapshot**) lives in [liveEdit.ts](../../src/inspector/liveEdit.ts): while a slider moves, `useLiveEdit.setLive(nodeId, { speed })` (or `trim`, `adjust`, `volume`) holds the value as a transient override that `MediaView` / `AudioView` read on top of node data — the canvas store is untouched, fifty pointer moves make zero undo entries. On release the slider dispatches `speed.set` / `trim.set` / `adjust.set` / `py.setAudioProps`, whose body snapshots **once** and only on a real change, and the override clears (`clearLive` in the handler's `finally`, so a refused commit never leaves the preview on a value the store never got). Undo therefore restores the value from *before the gesture*. `usePlayhead` (`t`, `seek { t, seq }`) is the shared playhead the preview writes and the ranges read.

Speed is a section of the Inspector's Adjust tab; trimming happens on the strip under the canvas (the card's own sequence writes the card's trim through `trim.set` when its clip's edges move). Both commands are video-only (`mediaTypeOf`), `undo: "internal"`, agent-visible.

### The colour grade

**Schema first.** [schema.ts](../../src/media/grade/schema.ts) declares every parameter *once*, in the call that builds its zod field: `PARAMS` (the Basic tab — Color: temp, tint, saturation; Lightness: exposure, contrast, highlight, shadow, whites, blacks, brilliance; Effects: sharpen, clarity, particles, fade, vignette) and `HSL_PARAMS` (hue, saturation, brightness for each of the eight ranges red … magenta centred on `RANGE_HUES`). Bipolar values run −100…100, unipolar 0…100, `0` is identity everywhere; `enabled` and `hsl.enabled` are bypasses (keep the values, apply nothing); `lut` is a reserved slot with no UI. The sliders iterate `PARAMS` / `HSL_PARAMS` — a range typed into UI code is a bug and `tests/grade.tabs.test.ts` greps for one. `AdjustPatchSchema` is the strict deep-partial `adjust.set` takes (an unknown key at any level is `BAD_PARAMS`, never a silent no-op; `lut` is not patchable). `adjustOf(raw)` is what a stored grade *means*: the validated grade, or identity when absent or malformed (memoized per object, so selectors keep a stable reference). `isIdentity` asks "all values zero?", `isEffective` asks "does it change any pixel?" (the bypasses honoured), `hasSpatial` asks whether the second shader pass is needed, `adjustKey` is the canonical value string in schema order (equality decisions use it), `adjustHash` (FNV-1a over that string) is only a cache key.

**One chain, baked.** [bake.ts](../../src/media/grade/bake.ts) is pure: `gradePixel` runs exposure → white balance → contrast → tone → brilliance → saturation → HSL → fade on an sRGB pixel (an approximation the handbook states; brilliance is a per-pixel approximation of a local-contrast operator). `bakeLut(a)` samples that chain on the 33³ grid with red varying fastest — the `.cube` / ffmpeg `lut3d` order — and `lutToRgba8` quantises it for upload. [exportGraph.ts](../../src/media/grade/exportGraph.ts) is the export contract: the same LUT plus the spatial passes mapped to the nearest ffmpeg filters (`unsharp`, `vignette`, `noise`). **Preview = export by construction**: nobody re-implements the maths in a second place. [lutCache.ts](../../src/media/grade/lutCache.ts) keeps the last eight baked LUTs by hash so a value the user returns to never bakes twice.

**One renderer, leased.** [renderer.ts](../../src/media/grade/renderer.ts) creates the one `<canvas>` with the one WebGL2 context lazily (`getGradeRenderer()`, `null` where WebGL2 is missing — decided once per session). A frame is: upload the media element as a texture → the LUT pass (the 33³ RGBA8 3D texture, trilinear) → optionally the spatial pass (sharpen, clarity, vignette, particles) through an intermediate framebuffer. The drawing buffer is capped at `MAX_EDGE` = 1920. `claim(token)` / `release(token)` is the lease; `subscribe` tells the previous owner. Context loss is refused (`preventDefault`) and everything is rebuilt on restore with the last grade re-uploaded. Foreign-origin media is requested with `crossOrigin="anonymous"` (the Tauri asset protocol answers CORS for the window origin); a source WebGL cannot read fails the draw instead of throwing. `renderToImageData` renders into an offscreen framebuffer and reads pixels back — the thumbnail path, which never flashes the visible canvas.

**The overlay.** [useGradeOverlay.ts](../../src/media/grade/useGradeOverlay.ts) is how `MediaView` shows a grade: while the effective grade changes pixels, the hook claims the renderer, parks its canvas in the box's `.grade-slot` (React never reconciles inside it) over the media element with the same `object-fit: contain`, and paints every presented video frame (`requestVideoFrameCallback` where the platform has it, a paused-aware `requestAnimationFrame` loop otherwise), once per image load, and again whenever the grade's hash changes. The canvas stays **invisible until the first draw of the current source** — the WebGL front buffer survives being moved between boxes, so without this the previous node's graded frame would cover the next node's poster. During a drag, bakes are **coalesced to one per animation frame**: the newest grade of each frame is baked and painted, the intermediate ones skipped. The hook returns `"off" | "on" | "unavailable" | "lost"`, and `MediaView` shows a notice for the last two. A yielding `MediaView` gives up the lease too (for images as well), so the fullscreen viewer's overlay is never stolen by a re-run of the Inspector's effect.

**Graded thumbnails.** [thumbs.ts](../../src/media/grade/thumbs.ts) renders a card's poster through its grade once, offscreen, at `THUMB_EDGE` = 1280 px, encodes a JPEG and keeps the object URL in an in-memory LRU of `THUMB_MAX` = 200 keyed `adjustHash + posterUrl`. Nothing touches the blob store (**I16**): the stored bytes never change. The URLs register as foreign (`grade-thumb`) so the media stats count them; eviction revokes — but never a thumbnail a mounted card is showing: `useGradedPoster` ([useGradedPoster.ts](../../src/media/grade/useGradedPoster.ts)) **pins** the key while the card is mounted, the LRU evicts the oldest *unpinned* entry and may exceed 200 while everything on screen is pinned. Cards re-render on a **commit** only (the hook reads the stored grade, never the live override); a card shows the plain poster while the render is in flight, without WebGL2, or for a foreign origin that refuses CORS. The hover `<video>` on a card stays the raw clip.

**The controls are commands (I18).** [adjust.ts](../../src/commands/defs/adjust.ts) registers `adjust.set { nodeId, patch }` (validated whole; one undo step per real change; a grade equal to the default is stored as *nothing* — the key leaves), `adjust.reset { nodeId, group? }` (`color` / `lightness` / `effects` / `hsl` with its flag kept / everything), `adjust.setEnabled { nodeId, section, enabled }`, `adjust.copy { nodeId, paths? }` (the whole grade or only the named parameters — several copies add up; session-only module state, `undo: "none"`) and `adjust.paste { nodeIds }` (one undo step for the whole paste, nodes already carrying the grade skipped). The bodies live in `src/inspector/nodeEdits.ts`. Every value control in the Basic and HSL tabs dispatches one of these on commit with the live value in `useLiveEdit.adjust` (the *whole* grade, so the renderer re-bakes from one object; the commit is the one-field patch merged over the stored base). `useGrade(nodeId)` gives a tab the grade to show: the live override, else `adjustOf(stored)`.

**The eyedropper** (`src/inspector/grade/eyedropper.ts`, used by the HSL tab) arms a one-shot capture-phase click on the Inspector preview, reads the *source* pixel under the click through a 2D canvas (the ungraded colour beneath the overlay — what the HSL masks classify; no second GL context), and picks the nearest range by hue distance, wrapping at 360°; a gray pixel picks nothing. The chosen range and the armed eyedropper are view state of the tab, not commands — the grade values are the commands.

**The Studio uses the same renderer.** A timeline clip carries `Clip.adjust` (the same `AdjustSchema`). The compositor's `gradedSource` in `src/plugins/studio/timeline/draw.ts` asks the leased renderer to draw the clip's element through its LUT and uses the renderer's canvas as the source; `Preview.tsx` claims the lease `studio.preview` while mounted and the export claims its own — so a clip grade is drawn by the one renderer in the preview and recorded from it in the export. A tainted source or a lost context falls back to the raw picture.

**The instruments** ([gradeStats.ts](../../src/media/grade/gradeStats.ts), on the Media card and in `system.snapshot.media`): `gradeContexts` (**must read 1**), `gradeBakeMs` (the last bake; about 4 ms plain, about 10 ms with an HSL range active), `gradeFrameMs` (a moving average of upload + passes), `gradedPosters` (the LRU's size).

### The media pool

[pool.ts](../../src/kernel/media/pool.ts) is one kernel selector everybody shares — the Studio, the canvas context menu, the Library's send guard. `readyVideoPool(nodes)` lists every card that passes `isReadyVideo` (status `ready` and a generated video or a video asset), `isReadyAudio` (status `ready`, `kind: "audio"`, bytes named) or `isReadyImage`, as `{ nodeId, nodeType, name, handle, meta }`; `handleOf(data)` resolves `blobKey` → blob, an ephemeral path → session URL, else a file. `meta.kind` says `video` / `audio` / `image`; `tags` and `categories` ride the meta so the Studio's Media search finds them. Piled cards are included — a pile is a layout fact, not a media fact. `poolIds` is the identity for change detection: the canvas store's subscription emits `studio.poolChanged { canvasId, nodeIds }` (ids only, throttled 100 ms per canvas, flushed on a switch) whenever that sorted id list changes, and the Studio re-reads `ctx.media.pool()` on it. **A plugin never emits that event** — it is the kernel's.

### Sound is media

`mediaTypeOf(node)` ([inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts)) reads the node type's manifest and returns the resolved type of the first non-system out port: `"image" | "video" | "audio" | null`. So an Audio card is media because its out port says `audio` — no plugin literal anywhere in core. `dataTypes: ["media"]` on an Inspector section means image or video, never audio: the grade must never apply to sound, which gets its own sections and its own preview. The Audio card (the python-models plugin's `py.audio`) **mirrors** its source video's media fields (`mirrorMedia`: path, blobKey, ephemeral, posterKey, width, height, durationSec, mediaDurationSec, avgColor — a reference, never a copy) and says `kind: "audio"`, `status: "ready"`, which is all `isReadyAudio` asks. The Library scans `AUDIO_EXTS` (mp3, wav, m4a, aac, ogg, flac, opus, wma, aiff) as `mediaKind: "audio"` and places them as asset cards with `kind: "audio"`, drawn by `AudioTile`. The transcriber's input is the union `sound` = audio | video.

### The seven golden rules and their instruments

1. **Bytes are written once** (the blob store or disk); everything else passes keys and handles. *Instrument:* `blobBytesEstimate`; Send-to-Library passes `mediaBlobKey` / `posterKey` references.
2. **One object URL per key per session** — every tab shares it. *Instrument:* `urls` and `media.urlMinted` (once per key).
3. **Disk video never enters JS memory for display**: `<video src=assetUrl>` streams; `fetch()` on media only for explicit byte work (hashing, waveform peaks, a reference upload, a screenshot scratch, an export).
4. **Events and commands carry handles, never Blobs or ArrayBuffers.** *Instrument:* `assertPayloadSerializable` on every emit in development.
5. **Tab switches cost zero media work**: the canvas stays mounted, stores and the URL cache persist, probes come from the cache. *Instrument:* `urls` and `probeCacheMisses` must not change across a tab-switch loop (the test simulates five loops over fifty keys).
6. **Decoders are scarce**: one hover `<video>` per surface, one fullscreen, one preview, two `IngestQueue(2)` instances. *Instrument:* `activeVideoSlots` / `peakVideoSlots` (probes count too).
7. **Any byte duplication is a named decision**, never an accident. The named ones in the code: browser-mode session files sent to the Library (their bytes exist only as a session URL, so they are copied under `libmedia:`), the Library preview's one screenshot scratch (a whole fetch of the shown clip into one offscreen element, counted and revoked on the next shot), and graded thumbnails (derived, in memory only). Content-keyed posters are the opposite of a copy: one record per file, shared by every node that shows it.

### The life of one video

```text
1. DROP        the file lands as a placeholder card; the probe queue decodes ONE frame → poster:h:<hash>
               (1280 px JPEG) + avgColor + facts; the URL cache primes the poster's URL; the card is "ready".
               A second drop of the same file: cache hit, no decoder, the SAME poster record and URL.

2. CANVAS      the card shows PosterImg(poster URL) — or the avgColor rectangle below zoom 0.28, or on a
               failed decode. Hover: one <video> on slot canvas.hover streams the file through the asset
               protocol (a generated clip resolves its blob URL only while hovered). Nothing is fetched.

3. INSPECTOR   one click selects: MediaView (slot canvas.inspector) mounts <video src=the same URL>, loops
               inside effectiveTrim at effectiveSpeed, registers itself for media.screenshot, stamps
               mediaDurationSec once. A speed drag: useLiveEdit → the preview follows → release → ONE
               speed.set → one undo step. A grade drag: the overlay leases the one renderer, re-bakes at most
               once per frame → release → ONE adjust.set → the card's graded thumbnail re-renders (in memory).
               Shift+F: the fullscreen viewer takes the slot AND the lease; the Inspector shows the poster.

4. STUDIO      the canvas store's subscription emits studio.poolChanged {ids}; the Studio re-reads
               ctx.media.pool() → { handle: {src:"file", path}, meta: { kind:"video", durationSec, posterKey,
               tags… } } — the same handle, the same URL, no re-read, no re-probe. Dropped on a timeline it is a
               clip; the Preview makes its element on demand (slot studio.preview), pre-makes the next two
               seconds' clips, draws Clip.adjust through the leased renderer, and the video is the clock.

5. LIBRARY     Send to Library passes the blob key / poster key as REFERENCES: one br_<fingerprint> item, no
               copy; the node is stamped libraryItemId.

Switching tabs anywhere along that path performs zero reads, zero probes, zero mints — the Media card's
URL count does not move.
```

## Decisions

### Handles and bytes

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every layer outside the media plane refers to bytes through a `MediaHandle` (`blob` / `file` / `ephemeral`) and carries facts beside it as `MediaMeta`. | Bytes exist once; a handle is cheap to pass, log, persist and compare (`handleId`). | Passing Blobs between slices; a URL as the identity (session-bound). |
| Blob-store keys are opaque and may nest (`poster:genvid:<id>`, `poster:h:<hash>`); nothing splits a key on `:`. | A key is an address, not a structure; nesting lets a poster be found from its clip's key by convention. | Parsing keys. |
| A disk path is canonicalised (forward slashes, lower-cased drive letter) before a handle is built. | One file must have one identity for the probe cache and the waveform cache. | Keying on the raw string (two spellings, two records). |
| `ephemeral` handles are never persisted and never cached. | A `blob:` URL is new every session and every re-drop; a cache row could never hit and a stored handle would be dead on reload. | Caching browser-mode drops by size + mtime. |
| The kernel media modules import neither storage nor platform; `mediaWiring.ts` injects `readBlob`, `fileUrl`, the probe source, the pool's nodes and the grade stats at module evaluation. | The kernel runs in Node tests with no DOM and swaps its dependencies; the app wires once and every hook is wired for free. | Kernel imports of the blob store (untestable, circular). |
| `mediaService` is the one door for plugins and agents (`url`, `posterUrl`, `meta`, `pool`, `stats`). | One place to count, one place to change. | Each plugin minting its own URLs. |
| Bytes are read whole only for byte work: hashing, waveform peaks, a reference upload, the Library screenshot scratch, an export. | Display streams through the asset protocol; a whole read for display would defeat the plane. | `fetch()` + blob URL for playback. |
| Any byte duplication is a named decision in the docs, never an accident. | The counters must explain every byte. | Silent copies. |

### Ingest and the probe

| Decision | Why | What we rejected |
| --- | --- | --- |
| Probing happens inside the webview with an offscreen `<video>` / `Image` and a canvas. | The webview's own decoders do the work; no ffmpeg, no sidecar to ship. | ffmpeg / ffprobe. |
| Placeholder cards appear instantly in an 8-column grid; facts arrive as each probe lands. | Five hundred files must not freeze the window; a grid keeps landscape and portrait cards from overlapping. | Waiting for the probes; one pile. |
| The ingest queue runs two probes at once; the Library has its own two. | Decoders are expensive; two keeps the UI responsive and the count bounded. | Unbounded parallel probes. |
| A placeholder is born `kind: "video"` and corrected in `enqueueProbe` (C12). | The grid is built shape-blind and kind-blind for speed. | Hand-building placeholders per kind. |
| The probe cache is consulted first; a hit hydrates the card without creating a `<video>`. | A re-drop of a 500-file folder must be near-instant. | Re-probing every drop. |
| A hit counts only while its shared poster still exists; a stale hit is forgotten and probed again. | A partial reset can wipe posters but not the cache. | Trusting the record. |
| Two nodes of one file dropped together share one in-flight decode. | The same bytes give the same result. | Two decodes, two posters. |
| Posters of dropped files are content-keyed (`poster:h:<hash>`), shared by every node of the file. | One record, one URL — the opposite of a copy. | A poster per node. |
| The browser `File` supplies size + mtime; a disk path is `stat`-ed once inside the probe job. | The placeholder grid stays instant; one IPC per file is the price of the cache key. | Stat-ing on the drop event (delays the cards). |
| Each probe is a kernel run (`ingest.probe`) visible in Processes, not cancellable. | The user can see what is in flight. | Hidden work. |
| Hydration is a background patch, never an undo step. | Facts arriving are not a user action. | Snapshotting per probe. |

### Posters

| Decision | Why | What we rejected |
| --- | --- | --- |
| Posters are 1280 px on the longest edge, JPEG quality 0.9, for every producer (probe, graded thumbnails, repair). | A card at 2× DPR or a zoomed canvas must not stretch; one constant fixes the grid, the cards and the panes. | A per-surface size; automatic regeneration of old libraries (a re-read of every clip at boot). |
| The downscale halves step by step with high-quality smoothing. | A large one-pass reduction loses detail. | One `drawImage`. |
| The frame is taken at 1 s (10 % of a very short clip); a near-black frame gets one retry at a quarter of the clip. | Clips fade in from black; a black poster says nothing. | Always the first frame. |
| The 1 × 1 average-colour readback is guarded; a tainted canvas costs the colour, never the poster. | A foreign origin without CORS must not lose the picture. | Letting the readback throw. |
| A source asks for CORS only off-origin (`crossOriginFor`). | Same-origin and `blob:` URLs need nothing; a needless CORS request can fail a load. | `crossOrigin` everywhere. |
| A generated video's poster is proven (decoded) before it is stored; a failed proof decodes the clip's first frame locally. | The provider's thumbnail is best-effort; the local decode is the same probe every dropped file gets. | Trusting the provider; a retry button. |
| Every card picture renders through `PosterImg` (`onError` → the average colour). | The broken-image glyph must never show, whatever the bytes. | Per-card handlers. |
| Posters are repaired on every canvas open (a sweep) and on a failed decode (`PosterImg.onFail`), one attempt per card per session, with `prime(replace)` so mounted consumers re-resolve. | A card must never keep an empty picture; a replaced URL must not go dead under an `<img>`. | Regenerating everything; a manual button. |
| Old libraries regenerate thumbnails on demand (Settings → Library hygiene). | Posters are content-keyed and never garbage-collected, so a migration would re-read every clip at boot. | A migration. |
| A Library card shows a poster, a spinner or a Retry — never an endless spinner. | A failure must say so and offer the next step. | A toast per failed probe. |
| Deleting a canvas never deletes posters; canvas duplication shares keys (C13). | Posters are shared across canvases, the Library, prompts and the Studio; a future collector must ref-count first. | Cascading deletes. |

### URLs

| Decision | Why | What we rejected |
| --- | --- | --- |
| One object URL per blob-store key per session, shared by every tab. | Every consumer needs the same stable `src`. | A URL per mount. |
| URLs are never revoked (C25). | A card's `<img>` is re-created every time it leaves LOD, a pile or a tab; revoking would cost a store re-read plus a new URL each time — the never-revoke rule is why the app feels instant. | Revoke on unmount; a garbage collector (a measured future decision, not a drive-by). |
| `prime(replace)` revokes the URL it orphans and emits `media.urlReplaced`. | A replaced key must not leak a URL, and a mounted consumer must not keep a dead one. | Silent replacement. |
| A key whose bytes are absent is remembered as missing. | One store read, not one per tab switch. | Re-reading a missing key. |
| Concurrent reads of one key share one in-flight promise; a prime clears an in-flight read. | Two mounts in the same frame must not read twice; a racing read must not overwrite new bytes with old. | Independent reads. |
| Foreign minters register their URLs with the cache. | `stats()` must count every object URL, whoever minted it. | Uncounted scratch URLs. |
| `usePosterUrl` / `useMediaUrl` scope their state to the key / handle id, subscribe to `media.urlReplaced`, and resolve a failed read to `null`. | A key change must never show the previous key's URL for a frame; a failed read must never be an unhandled rejection; a repaired poster must appear without a remount. | Unscoped state. |
| `useMediaUrl` keys its effect on `handleId`, not object identity. | A new handle object with the same id must not re-resolve. | Object identity. |
| A generated-video card resolves its clip's blob URL only while hovered. | Twenty cards opening their clips' blobs at mount made a populated canvas crawl. | Resolving at mount. |

### Decoders and surfaces

| Decision | Why | What we rejected |
| --- | --- | --- |
| Every mounted `<video>` / `<audio>`, on screen or offscreen, reports a slot; the registry is pure bookkeeping. | The count is the instrument; the rule is enforced by tests reading the sources, not by refusing mounts. | A gatekeeper that refuses to mount. |
| One preview box (`MediaView`) serves the Inspector, the fullscreen viewer and the Library's pane. | One decoder while previewing (I17); one place for trim, speed, grade and the playhead. | A `<video>` per surface; the Library's own clip editor. |
| `MediaView` yields to the fullscreen viewer and to a hidden canvas tab — never to a card's hover preview. | The fullscreen viewer replaces the preview; a hidden canvas kept decoding and driving the shared playhead; but unmounting on hover restarted the clip every time the mouse crossed a card. | Suppressing hover previews; pause-and-resume. |
| A hover preview may briefly be a second decoder. | Rule 6 always allowed hover cards a decoder. | Blocking hovers while the Inspector plays. |
| A yielding box gives up the grade lease too (images included). | A re-run of the Inspector's lease effect would steal the canvas from the visible viewer. | Yielding the video only. |
| The Studio preview may hold two decoders during a transition and pre-makes the next two seconds' clips (at most eight live). | A crossfade needs both frames; a cut boundary must be a frame, not a stall. | Drawing transitions from posters; making elements at the cut. |
| Exactly one mounted Studio `Preview` drives the transport; the others are stills; the playing video is the clock. | Two players fought over the one audio graph; seeking the video to the wall clock every frame jerked. | A transport per document. |
| `mediaDurationSec` is a new field; `durationSec` keeps meaning "requested". | A re-run re-requests `durationSec`; overwriting it with the decoded 8.04 s would snap to another catalog duration. | Overwriting `durationSec`. |
| The playhead loop reads trim and the reporter through refs. | Sixty window changes a second during a drag must not rebuild it. | Effect dependencies on trim. |
| A seek request carries a sequence number; a newly mounted clip forgets pending seeks. | The same second can be asked twice; a later clip must not replay the previous clip's seek. | A plain time value. |
| Node double-click reveals the Inspector; fullscreen is the preview's double-click, Shift+F or `media.fullscreen`. | Plain F is "fit everything"; the Inspector is the video player. | Overloading F by context. |
| `media.screenshot` takes the frame of the mounted preview (newest surface wins) and is `NOT_READY` otherwise. | "What you see is what you get" — an offscreen decode could land on another frame. | An offscreen decode at the playhead; a Library round trip. |
| `isDisplayable` is manifest-driven (`mediaTypeOf` + a `ready` status when the node has one). | A plugin's media node gets fullscreen exactly like the built-in cards; no type literal. | Type lists. |
| The native control bar is off while the grade overlay paints; click toggles play. | The bar is painted inside the `<video>`, under the opaque canvas — invisible but clickable. | Insetting the canvas above the bar (an ungraded band). |

### Waveforms and sound

| Decision | Why | What we rejected |
| --- | --- | --- |
| Peaks are cached per media URL, shared by the card, the clip and the tile. | Three readers pulled a 190 MB file three times over on every selection. | A cache per reader / item id. |
| The size is checked before any download (a stat, else a HEAD, else the caller's hint); over 400 MB or 600 s means "no waveform", remembered. | A whole read of a huge file must never start. | Reading then discarding. |
| The decode is idle-scheduled. | A click or a drag never waits behind it. | Decoding on selection. |
| A disk file that `fetch()` cannot read falls back to the fs plugin. | The asset protocol may refuse some reads; the file is still there. | Failing silently. |
| A clip without audio, or one the browser cannot decode, yields a flat line and a `waveform` Terminal line. | The user sees "no audio" instead of an error, and the Terminal says why. | Throwing. |
| The Audio card mirrors its video's bytes (`kind: "audio"`, `status: "ready"`) — a reference, never a copy. | One duck-typed predicate (`isReadyAudio`) lets the pool, the Library and the sequences take it without naming the plugin; no second copy of the media (I16). | Extracting a WAV in the webview. |
| `mediaTypeOf` answers `audio`; `dataTypes: ["media"]` means image or video, never audio. | The grade must never apply to sound; sound gets its own sections and preview. | A separate "sound" registry. |
| Sound has its own stage (`AudioView`): the waveform large, a play button, click-to-seek. | A picture box is the wrong shape for sound. | A black video box. |
| One `drawWave` draws every waveform (the view, the tile, the card). | Every waveform in the app looks the same. | Per-surface drawing code. |
| The Library scans audio extensions as `mediaKind: "audio"`. | A sound file is a library item like a clip. | Ignoring audio files. |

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
| The spatial pass (sharpen, clarity, vignette, particles) is a second fragment pass, skipped when all four are 0, documented "near-identical" to its ffmpeg mapping. | A LUT cannot see neighbours; the mapping is stated. | Folding sharpen into the LUT (impossible); dropping the controls. |
| Grain is re-seeded per frame on screen and fixed in thumbnails. | Moving grain is the look; a thumbnail must be stable. | One seed everywhere. |
| ONE `GradeRenderer` with a claim / release lease; its canvas is moved into whichever box holds it. | One GL context app-wide (I17); a context belongs to its canvas, so one canvas cannot be in two places. | A canvas per box; `transferControlToOffscreen`. |
| The parked canvas stays invisible until the first draw of the current source. | The front buffer survives re-parenting; the previous node's frame would cover the next node's poster. | Showing at once. |
| Context loss is refused and rebuilt on restore; a lost context reads "paused", not "needs WebGL2". | The browser restores contexts; the notice must be truthful. | Treating loss as absence. |
| Foreign-origin media loads with `crossOrigin="anonymous"`. | The asset protocol answers CORS for the window origin; without the attribute the frame is tainted and the upload throws. | Proxying files through blob URLs (a whole read per clip). |
| Baked LUTs are cached (eight, LRU); bakes are coalesced to one per animation frame during a drag; the grid stays 33³. | A value returned to never bakes twice; a bake (about 4 ms, about 10 ms with HSL) fits a frame; a coarser drag-time grid would band mid-gesture. | A bake per input; a 17³ drag LUT; a worker bake. |
| Drawing-buffer caps: 1920 px for previews, 1280 px for thumbnails. | A 4K clip previews at 1080p-class cost in a box far smaller than that; a graded copy must not be smaller than the poster. | Uncapped buffers. |
| Graded thumbnails are an in-memory LRU of 200 object URLs registered as foreign and revoked on eviction — never the blob store (I16). | Stored bytes never change; the stats must count them; a poster is small and re-renderable. | A new blob key per grade. |
| Mounted cards pin their thumbnail key; the LRU evicts the oldest unpinned entry and may exceed 200. | An evicted URL under a live `<img>` is a revoked URL — the card went plain for good. | Re-rendering on eviction; a bigger cap. |
| Cards re-render on a commit only; the hover `<video>` stays the raw clip. | A card must not re-render per slider input; a hover is a second decoder at most briefly and must not steal the lease. | Live thumbnails; leasing the renderer to hovers. |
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
| `studio.poolChanged` carries ids only, throttled 100 ms per canvas and flushed on a switch; only the kernel emits it. | An event must never carry media; a drag replaces the nodes array every frame. | Payloads with handles; per-change events. |

## Rules that must hold

- **I11 (the media plane):** bytes are written once and referenced by key / handle everywhere; one object URL per key per session; disk media streams through the asset protocol and is never `fetch()`ed whole for display; events and commands carry handles, never Blobs; switching tabs performs zero media re-reads and zero re-probes. `tests/mediaPlane.test.ts` and `system.snapshot.media` are the gates.
- **I9:** per surface at most one hover `<video>`, one preview, one fullscreen; a bounded ingest queue; LOD flat rectangles below zoom 0.28; every `<video>` mount site reports to the slot registry.
- **I16:** trim, speed and the grade are `node.data` parameters; stored bytes never change; graded thumbnails are an in-memory LRU, never the blob store.
- **I17:** one decoder and one WebGL renderer app-wide while previewing (the Inspector, fullscreen and the grade share the single video slot); the named exceptions are a brief hover decoder and the Studio preview's two decoders during a transition; `stats().gradeContexts` reads 1.
- **I18:** every value control dispatches a schema'd, agent-visible command (`trim.set`, `speed.set`, `adjust.*`, `py.setAudioProps`, `media.screenshot`, `media.fullscreen`).
- **I19:** one drag = one snapshot; `onInput` is a no-snapshot live override, `onCommit` is the command.
- **I20:** a malformed stored grade renders as identity; the bytes are preserved.
- **C12:** assets are born `kind: "video"` and corrected in `enqueueProbe`; never hand-build placeholders.
- **C13:** posters are shared; deleting a canvas never deletes posters; any future collector ref-counts across canvas, Library, prompts and Studio first.
- **C14:** ephemeral browser files die on reload; handles tolerate a dead path (the poster renders, playback warns).
- **C24:** events carry handles not Blobs; no `fetch()` of whole media for display; the URL cache is the only URL minter for blob-store keys and the media service counts the rest.
- **C25:** object URLs are never revoked by design; instrument the size; a collector is a measured decision recorded in the decision log.
- Changing the colour maths in `bake.ts` is ask-first (`tests/grade.bake.test.ts` pins it).
- `studio.poolChanged` is emitted by the kernel only; a plugin re-reads `ctx.media.pool()` on it.
- The hover `<video>` on a card stays the raw clip; only the poster is graded.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/kernel/protocol/media.ts](../../src/kernel/protocol/media.ts) | `MediaHandleSchema`, `MediaMetaSchema`, `handleId` |
| [src/kernel/media/urlCache.ts](../../src/kernel/media/urlCache.ts) | the URL cache: `get`, `getMany` (the unknown keys in ONE store read through the injected `readMany`), `peek`, `prime`, `registerForeign`, `releaseForeign`, `stats`; `media.urlMinted` / `media.urlReplaced` |
| [src/kernel/media/probeCache.ts](../../src/kernel/media/probeCache.ts) | `probeCacheKey`, `canonicalPath`, `contentPosterKey`, `createProbeCache`; `media.probeCached` |
| [src/kernel/media/videoSlots.ts](../../src/kernel/media/videoSlots.ts) | `acquireVideoSlot`, `videoSlotStats` |
| [src/kernel/media/pool.ts](../../src/kernel/media/pool.ts) | `readyVideoPool`, `isReadyVideo`, `isReadyAudio`, `isReadyImage`, `handleOf`, `poolIds` |
| [src/kernel/media/mediaService.ts](../../src/kernel/media/mediaService.ts) | `mediaService.url / posterUrl / meta / pool / stats`, `MediaStats`, `GradeStatsView` |
| [src/media/mediaWiring.ts](../../src/media/mediaWiring.ts) | injects the blob-store read, `fileUrl`, the probe cache, the pool's nodes and the grade stats into the kernel |
| [src/media/probe.ts](../../src/media/probe.ts) | `probeAndPoster`, `posterSize`, `POSTER_MAX`, `POSTER_QUALITY` |
| [src/media/ingestQueue.ts](../../src/media/ingestQueue.ts) | `IngestQueue` — the bounded probe pool |
| [src/state/controller.ts](../../src/state/controller.ts) | `ingestFiles`, `enqueueProbe`, `identify`, `probeDeps`, `ingestStats` — the cache-first probe job |
| [src/media/gridPlace.ts](../../src/media/gridPlace.ts) | where N dropped files land (`GRID_COLS`, `CELL_W`, `CELL_H`) |
| [src/media/ensurePoster.ts](../../src/media/ensurePoster.ts) | `posterDecodes`, `proveVideoPoster` |
| [src/media/repairPoster.ts](../../src/media/repairPoster.ts) | `repairVideoPoster`, `sweepVideoPosters`, `armPosterRepair` |
| [src/canvas/nodes/PosterImg.tsx](../../src/canvas/nodes/PosterImg.tsx) | the card picture that falls back to the average colour |
| [src/media/posterUrls.ts](../../src/media/posterUrls.ts) | `usePosterUrl`, `getPosterUrl`, `peekPosterUrl`, `primePosterUrl` |
| [src/media/useMediaUrl.ts](../../src/media/useMediaUrl.ts) | `useMediaUrl(handle)` |
| [src/media/useVideoSlot.ts](../../src/media/useVideoSlot.ts) | `useVideoSlot(surface, active)` |
| [src/media/MediaView.tsx](../../src/media/MediaView.tsx) | the one preview box |
| [src/media/AudioView.tsx](../../src/media/AudioView.tsx) | the sound stage, `drawWave` |
| [src/canvas/nodes/AudioTile.tsx](../../src/canvas/nodes/AudioTile.tsx) | an audio asset's waveform picture on the canvas |
| [src/media/Fullscreen.tsx](../../src/media/Fullscreen.tsx) | the fullscreen viewer (node form + src form) |
| [src/media/fullscreenNav.ts](../../src/media/fullscreenNav.ts) | `fullscreenRing`, `stepFullscreen` — where Left / Right go |
| [src/preview/displayable.ts](../../src/preview/displayable.ts) | `isDisplayable` |
| [src/media/previewVideos.ts](../../src/media/previewVideos.ts) | the mounted preview `<video>` registry for `media.screenshot` |
| [src/media/screenshot.ts](../../src/media/screenshot.ts) | `screenshotNode` |
| [src/media/SizeCtl.tsx](../../src/media/SizeCtl.tsx) | the tile-size slider every media grid shares |
| [src/media/waveform.ts](../../src/media/waveform.ts) | `getPeaks`, `sizeAllows`, `isFlatPeaks`, `MAX_BYTES`, `MAX_SECONDS`, `WAVE_BUCKETS`, `peaksCacheSize`, `forgetPeaks` |
| [src/media/editSchema.ts](../../src/media/editSchema.ts) | `SpeedSchema`, `TrimSchema`, `clipDuration`, `effectiveTrim`, `effectiveSpeed`, `isWholeClip` |
| [src/inspector/liveEdit.ts](../../src/inspector/liveEdit.ts) | `useLiveEdit`, `liveEditOf`, `usePlayhead` |
| [src/commands/defs/inspector.ts](../../src/commands/defs/inspector.ts) | `trim.set`, `speed.set`, `media.screenshot`, `media.fullscreen`, `media.exitFullscreen` |
| [src/media/grade/schema.ts](../../src/media/grade/schema.ts) | `AdjustSchema`, `AdjustPatchSchema`, `PARAMS`, `HSL_PARAMS`, `adjustOf`, `isEffective`, `adjustKey`, `adjustHash` |
| [src/media/grade/bake.ts](../../src/media/grade/bake.ts) | `gradePixel`, `bakeLut`, `identityLut`, `lutToRgba8`, `LUT_SIZE` |
| [src/media/grade/lutCache.ts](../../src/media/grade/lutCache.ts) | the eight-entry LUT LRU |
| [src/media/grade/shaders.ts](../../src/media/grade/shaders.ts) | the vertex shader, the LUT pass, the spatial pass |
| [src/media/grade/renderer.ts](../../src/media/grade/renderer.ts) | `GradeRenderer`, `getGradeRenderer`, `crossOriginFor`, `fitSize`, `MAX_EDGE` |
| [src/media/grade/useGradeOverlay.ts](../../src/media/grade/useGradeOverlay.ts) | the lease + frame loop inside `MediaView` |
| [src/media/grade/thumbs.ts](../../src/media/grade/thumbs.ts) | `createThumbCache`, `renderGradedPoster`, `pinGradedPoster`, `THUMB_MAX`, `THUMB_EDGE` |
| [src/media/grade/useGradedPoster.ts](../../src/media/grade/useGradedPoster.ts) | a card's graded poster URL |
| [src/media/grade/gradeStats.ts](../../src/media/grade/gradeStats.ts) | `gradeBakeMs`, `gradeFrameMs`, `gradedPosters`, `gradeContexts` |
| [src/media/grade/exportGraph.ts](../../src/media/grade/exportGraph.ts) | the export contract: the LUT + the ffmpeg-mapped spatial passes |
| [src/commands/defs/adjust.ts](../../src/commands/defs/adjust.ts) | `adjust.set / reset / setEnabled / copy / paste` |
| [src/inspector/nodeEdits.ts](../../src/inspector/nodeEdits.ts) | the command bodies: `setTrim`, `setSpeed`, `setAdjust`, `resetAdjust`, `copyAdjust`, `pasteAdjust` |
| [src/inspector/grade/](../../src/inspector/grade/) | `BasicTab`, `HslTab`, `eyedropper.ts`, `useGrade` |
| [src/inspector/sections/adjust.tsx](../../src/inspector/sections/adjust.tsx) | the Adjust section's header (bypass, tabs, copy / paste / reset) |
| [src/inspector/sections/speed.tsx](../../src/inspector/sections/speed.tsx) | the speed slider |
| [src/kernel/registry/inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) | `mediaTypeOf`, `sectionApplies` |
| [src/plugins/python-models/transcript.ts](../../src/plugins/python-models/transcript.ts) | `mirrorMedia`, `MIRRORED_FIELDS` |
| [src/plugins/studio/timeline/draw.ts](../../src/plugins/studio/timeline/draw.ts) | the compositor's `gradedSource` through the leased renderer |
| [src/plugins/processes/ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx) | the Media card that shows `mediaService.stats()` |
| [docs/handbook/media-plane.md](../handbook/media-plane.md) | the handbook page on handles, caches, slots and the seven rules |
| [docs/handbook/color-pipeline.md](../handbook/color-pipeline.md) | the handbook page on the grade: the maths in order, the LUT, the lease, the commands |
| [tests/mediaPlane.test.ts](../../tests/mediaPlane.test.ts) | the URL cache, the tab-switch loop, the probe cache, video slots, the pool, the instruments |
| [tests/grade.bake.test.ts](../../tests/grade.bake.test.ts) | the reference tests for the colour maths |
| [tests/grade.thumbs.test.ts](../../tests/grade.thumbs.test.ts), [tests/grade.renderer.smoke.test.ts](../../tests/grade.renderer.smoke.test.ts), [tests/grade.tabs.test.ts](../../tests/grade.tabs.test.ts), [tests/grade.schema.test.ts](../../tests/grade.schema.test.ts), [tests/grade.commands.test.ts](../../tests/grade.commands.test.ts) | the LRU with pins, the GL smoke (skipped headless), the no-hand-ranges grep, the schema, the commands |
| [tests/fp2.posters.test.ts](../../tests/fp2.posters.test.ts), [tests/audioMedia.test.ts](../../tests/audioMedia.test.ts), [tests/inspector.commands.test.ts](../../tests/inspector.commands.test.ts) | poster size and quality, sound as media, the gesture contract |

## Things that trip people up

- **Passing a Blob in an event or a command.** The hub's payload guard throws in development. Store the bytes once, pass `{ src: "blob", key }`.
- **Minting your own object URL for a blob-store key.** Use `usePosterUrl` / `useMediaUrl` / `mediaService.url`. If you must mint (a scratch element), `registerForeign` it and `releaseForeign` when done, or the Media card lies.
- **Revoking a URL "to be tidy".** A card somewhere still holds it. The cache never revokes; only `prime(replace)` and scratch owners do.
- **Mounting a `<video>` without `useVideoSlot`.** `tests/mediaPlane.test.ts` reads the sources and fails; `activeVideoSlots` stops being trustworthy.
- **Making `MediaView` yield to a hover.** It restarted the clip every time the mouse crossed a card. It yields to the fullscreen viewer and to a hidden canvas — nothing else.
- **Reading a card's picture from the blob store yourself.** A card shows `PosterImg(usePosterUrl(posterKey))`; a generated clip's poster key is `poster:<blobKey>` by convention, and `mediaService.posterUrl(handle)` knows that.
- **Typing a range into a slider.** Ranges come from `editSchema.ts` and `grade/schema.ts`; a test greps the tabs for a literal.
- **Writing the store on `onInput`.** That is a snapshot per pointer move — or, with a snapshot at commit, an undo that does nothing. `onInput` → `useLiveEdit.setLive`, `onCommit` → the command.
- **Reading the live override in a card.** Cards re-render on commits only; the override is for the preview.
- **Creating a second WebGL context** (a canvas per card, a hover overlay). `gradeContexts` must read 1; lease `getGradeRenderer()`.
- **Grading the thumbnail into the blob store.** I16: graded posters are memory only; the stored bytes never change.
- **Changing the maths in `bake.ts` casually.** The preview and the export share the LUT; the reference tests pin it; ask first.
- **Emitting `studio.poolChanged` from a plugin.** The kernel emits it from the canvas store's subscription; plugins listen and re-read `ctx.media.pool()`.
- **Checking `node.type === "asset"` to find media.** Use `mediaTypeOf(node)`; a plugin's media node type joins for free, and an Audio card answers `audio`.
- **Applying the grade to sound.** `dataTypes: ["media"]` excludes `audio` on purpose.
- **Decoding a waveform on selection.** `getPeaks` already caches per URL, checks size first and waits for idle; call it, do not pre-read the bytes.
- **Guessing a screenshot time.** `media.screenshot` takes the mounted preview's frame or says `NOT_READY`; open the clip first.
- **Expecting a re-drop to probe.** It hits the probe cache and touches no decoder; a file rewritten in place with the same size and mtime keeps its old facts until it is re-saved.
- **A poster that seems "missing" after a partial reset.** The sweep on canvas open repairs it; a Library item offers Retry; Settings → Library hygiene regenerates thumbnails.

## Terms for the glossary

- **media plane** — the rules and modules that move media around the app as handles, never bytes
- **MediaHandle** — `{ src: "blob" | "file" | "ephemeral", … }`: where bytes live, never the bytes
- **MediaMeta** — the facts beside a handle: kind, duration, size, average colour, poster key, hash, tags
- **handleId** — `<src>:<locator>`, the stable map key of a handle
- **blob store** — the one IndexedDB store of raw bytes under opaque keys
- **poster** — the 1280 px JPEG still that stands in for a clip or image
- **probe** — learning a file's facts and drawing its poster with an offscreen decoder inside the webview
- **ingest queue** — the pool that runs at most two probes at once
- **probe cache** — `path + size + mtime → { meta, posterKey }`, so a re-drop never decodes
- **content-keyed poster** — `poster:h:<hash>`: one poster record per file, shared by every node of it
- **object URL** — a `blob:` URL the browser mints for in-memory bytes
- **URL cache** — one object URL per blob key per session, never revoked
- **foreign URL** — an object URL minted outside the cache that registers itself to be counted
- **video slot** — one mounted decoder; every `<video>` / `<audio>` reports one
- **MediaView** — the one preview box for the Inspector, the fullscreen viewer and the Library pane
- **yield** — a preview box showing its poster instead of a `<video>` because another surface needs the decoder
- **AudioView** — the sound stage MediaView renders for an audio card
- **waveform / peaks** — 640 loudness values per media URL, drawn as bars by `drawWave`
- **live edit** — a slider's value during a drag, held in `useLiveEdit`, never the store
- **trim** — the playable window `{ inSec, outSec }` of a clip; absent = whole clip
- **grade / adjust** — the colour numbers on a node, shaped by `AdjustSchema`; 0 = as shot
- **bypass** — the `enabled` flag that keeps a grade's values and applies none of them
- **LUT** — a 33³ colour look-up table; one LUT = one grade
- **bake** — sampling the colour chain onto the LUT grid
- **grade renderer** — the one WebGL2 canvas that paints media through a LUT
- **lease** — holding the grade renderer through `claim` / `release`; the newest claim wins
- **spatial pass** — the second shader pass for effects that need neighbouring pixels (sharpen, clarity, vignette, particles)
- **graded thumbnail** — a poster rendered through its grade, kept as an in-memory object URL
- **pin** — a mounted card holding its thumbnail key so the LRU never evicts it
- **media pool** — the ready media of the open canvas as handles + facts (`readyVideoPool`)
- **sound as media** — an audio card is media: `mediaTypeOf` answers `audio`, the pool lists it, sequences take it
- **average colour** — one colour per media from the probe; the LOD rectangle and the poster fallback
- **preview = export by construction** — the preview draws the LUT the export applies, so they cannot drift
