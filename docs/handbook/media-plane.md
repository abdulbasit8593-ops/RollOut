---
name: bcv-handbook-media
description: How B-Roll Canvas moves media WITHOUT moving bytes — MediaHandle/MediaMeta/handleId, the kernel URL cache (one object URL per key per session), the probe cache (a re-drop never touches a decoder), the video-slot registry, the one grade renderer, the seven golden rules with their instruments, the life of one video across canvas/Studio/Library/Documents, posters, boot, and the named exceptions; use when displaying, probing, passing or counting media.
---

# The media plane

## Purpose

The **media plane** is everything that touches the bytes of an image or a video: where they are stored, how a `<video>` or `<img>` gets something it can load, how a card learns a clip's length and poster, and how many decoders are alive. It is the part of the app most likely to make it slow, because video bytes are big and decoders are scarce.

The requirement it serves, in the owner's words: *videos already loaded are not re-read just because tabs change.* Performance is the core requirement of the product; nothing may lag, and a tab switch must cost nothing.

How we get it: bytes are written **once** — into the shared blob store or a file on disk — and everything else passes a **handle** (a small record that says where the bytes live, never the bytes themselves). One kernel service (`src/kernel/media/`) turns a handle into a URL through a cache that mints one object URL per key per session and never revokes it; a probe cache remembers a file's facts and poster so a re-drop never opens a decoder; every mounted `<video>` reports a *slot* so the count of decoders is a number you can read. The rules are law, not discipline, because each one has an instrument: `system.snapshot.media` and the **Media** card in Processes show the same counters.

## Handles, not bytes

Bytes live in exactly one place — the shared blob store (`getStorage().setPoster(key, blob)`, named after posters, holds every generated image, clip, poster and prompt image) or a file on disk. Everything else passes a **handle**:

| Handle | Example | Meaning |
| --- | --- | --- |
| `{ src: "blob", key }` | `{ src: "blob", key: "genvid:genvid_abc" }` | bytes in the blob store; the key is opaque and may nest (`poster:genvid:<id>`, `poster:h:<hash>`, `libmedia:<itemId>`) — nothing ever splits a key on `:` |
| `{ src: "file", path }` | `{ src: "file", path: "C:\\clips\\a.mp4" }` | on disk; plays through the Tauri asset protocol (`fileUrl`), never read into memory for display; canonicalize the path before building the handle |
| `{ src: "ephemeral", url }` | `{ src: "ephemeral", url: "blob:http://…" }` | browser-demo session blob; dies on reload — never persist these |

`handleId(h)` = `<src>:<locator>` is the stable map key. `MediaMeta` (`kind` = video | image | audio, `durationSec`, `width`, `height`, `avgColor`, `posterKey`, `contentHash`, `tags`, `categories`) travels beside a handle, never inside it. `src/kernel/protocol/media.ts` owns the shapes.

## The service (`src/kernel/media/`)

```ts
import { mediaService } from "src/kernel/media/mediaService";
await mediaService.url(h);        // blob → the cached object URL · file → fileUrl(path) · ephemeral → the url
await mediaService.posterUrl(h);  // poster: keys as-is · poster:<key> for stored clips · the probe cache for files
await mediaService.meta(h);       // facts from the probe cache (files); null when never probed
mediaService.pool();              // every READY video / image / audio card of the open canvas as { nodeId, nodeType, name, handle, meta }
mediaService.stats();             // { urls, blobBytesEstimate, foreignUrls, probeCacheHits, probeCacheMisses, urlCacheHits, urlCacheMisses,
                                  //   activeVideoSlots, peakVideoSlots, gradeBakeMs, gradeFrameMs, gradedPosters, gradeContexts,
                                  //   scheduler: { queued, running (a count per lane), parked, done, failed, cancelled, flushes } }
```

The kernel may import neither `storage/` nor `platform/`, so the app things it needs are **injected** at module evaluation by `src/media/mediaWiring.ts`: `readBlob(key)` (= the blob store read), `fileUrl(path)` (= `toMediaSrc`), the probe cache, `poolNodes` (= the open canvas's nodes) and `gradeStats` (the colour pipeline's counters). `posterUrls.ts` imports that wiring, so every `usePosterUrl` consumer is wired for free.

The same file builds **the app media scheduler** (`mediaScheduler`, from the pure queue in `src/kernel/media/scheduler.ts`). A *scheduler* is one queue that runs derived media work (picture URLs, thumbnails, graded pictures, waveform peaks, poster repairs) in order of need: a card on screen before a card off screen, at most a few jobs of each kind (*lane*) at once. Its inputs are the browser's frame callback (the ONE flush per frame that hands results to the page), the idle callback (background jobs start only when the page has nothing else to do; a 32 ms timer where the browser has none), and the *busy* signal: an interaction (`useApp.interacting`), a wheel / pinch gesture (`isGestureActive()`) or the Studio transport clock playing. While busy, heavy jobs wait and resume when the busy spell ends. A job of 4 ms or more shows as a `media.<kind>` span in the HUD's slowest row, and every job it creates counts `mediaQueued`. With nothing declared it asks for no frame and no idle slice at all. `stats().scheduler` reports its lanes, and the HUD's counters row shows them as **`media q`**: waiting / running jobs right now, `0/0` while idle (the tooltip has the per-lane numbers). A job whose kind has no handler yet waits as *parked* and starts once its handler registers. Plugins reach the same service as `ctx.media` (`url`, `posterUrl`, `meta`, `pool`, `stats`, `useUrl`).

**Card thumbnails** are made once and kept. A card's still has a 480 px copy in the blob store, `thumb:<sourceKey>` (a WebP at quality 0.8, a JPEG where WebP cannot be written), where the *source key* is the card's poster key, or an image's own bytes. Every picture a card shows is written by ONE writer, `storePicture` in `src/media/pictures.ts`: it stores the bytes, primes their URL, and stores, primes and **indexes** the thumbnail — handed over by the caller (the probe draws it from the same step-by-step downscale that made the poster, so a dropped file needs no second decode) or made by the scheduler's `makeThumb` job. `makeThumb` reads the picture, and a small pool of module workers (`src/media/thumbs/thumb.worker.ts`, spawned by `encodeThumb.ts`; a main-thread fallback where there is none) decodes, resizes and encodes it off the main thread; it is held while the app is busy, and a picture that is gone or cannot be decoded fails once and is not retried. `replace` (a re-probe, Regenerate thumbnails) re-primes both keys and throws away every result made from the old bytes. The *thumb index* (`src/media/thumbs/thumbIndex.ts`) is the set of every `thumb:` key, read with ONE key-only `listKeys("thumb:")` per session, so "does this thumbnail exist?" never touches IndexedDB. The `picture` job answers a card's URL for a tier: the thumbnail (the reads of one scheduler pump go to the store as ONE `getMany`), or the 1280 poster. The **back-fill** (`src/media/jobs/backfill.ts`) covers canvases saved before thumbnails existed: on every canvas open, and whenever the ready media changes (`studio.poolChanged`), it waits for an idle slice and asks for `makeThumb` at background priority for every card whose thumbnail is missing, the cards in view first. `armMediaJobs()` in `mediaWiring.ts` registers the two jobs and arms the back-fill; the app shell calls it once. Cards still draw their 1280 posters until the card picture component switches them to the thumbnails; the `thumb:` keys are a derived cache (never migrated, never collected; a factory reset clears them with the database).

**Card media components** (`src/media/card/`) are the one way a card will draw its media; the node components move onto them in the node-shell steps, so today they are used only by MediaView's poster. **`cardMediaOf(node)`** is the ONE description of what a card shows, decided from the node's own data and its node type's manifest (`ui.media`; where a manifest declares none, the media its out port carries: an image shows its own bytes, a video its poster with the clip on hover, a sound its waveform): the picture key, the clip, the sound, the average colour (`CARD_FALLBACK_COLOR` when there is none), the stored grade when it changes pixels, the hover rule (never for a stacked card) and the repair a video with clip bytes can get. **`CardPicture`** is ONE persistent `<img>` over the card's colour: the tier (`pictureTier` in `src/media/tiers.ts`: colour, the 480 px thumbnail, or the 1280 poster) comes from the box's size, the **settled zoom** and the device pixels; the `<img>` is never lazy and never unmounts, a new src is swapped in only after `decode()` of that src resolved (`createSwap`), and the colour tier hides the same element. A picture that cannot be shown leaves the colour and, for a video with clip bytes, asks for a **`posterRepair`** job (the clip's first frame becomes the poster; every card of that poster re-reads it). **`CardMedia`** adds the hover video: after the hover intent (150 ms over the card with a real pointer move after the last canvas wheel, never during a gesture; ONE app instance, `cardHover()`, writes the one hover slot) a `<video>` mounts over the picture at opacity 0 with `poster=` set, is revealed on its first decoded frame (`requestVideoFrameCallback`), reports its `canvas.hover` slot and drives `clocks.hover`. **`CardWave`** draws a sound card's persisted waveform (a dotted centre line until it exists) and never decodes a file in the page; its lit part follows `clocks.inspector`, which MediaView and AudioView drive whenever they report their time. The needs go through **`usePicture`** / **`usePeaks`** (`src/media/card/usePicture.ts`: one owner per component, `declare` on a key change, `reprioritize` on a priority change, `release` on unmount) at the card's priority (**`useCardPriority`**: selected or hovered first, then the settled view's `visible`, `near` and `background` classes from `src/canvas/cardVisibility.ts`). The **settled view** (`src/canvas/settledZoom.ts`) is the canvas viewport published only when no gesture runs. An effective grade adds the **`graded`** job: the tier's picture rendered at the tier's edge (`GRADE_EDGE` in `src/media/grade/thumbs.ts`: 480 for a thumbnail, 1280 for a poster) on the gpu lane, one render per frame, never started while busy, kept in the in-memory LRU under the job key (I16). The scheduler's answers stay honest: a URL the cache replaced (`media.urlReplaced`) and a graded URL the LRU evicted are forgotten, so the next need reads again.

### The pool (`pool.ts`)

`readyVideoPool(nodes)` is the ONE selector that says what media the open canvas offers: every card with `status: "ready"` that is a video (`isReadyVideo`), an image (`isReadyImage`) or an audio card (`isReadyAudio` — `kind: "audio"` with bytes). Piled cards are included — a pile is a layout fact, not a media fact. `handleOf(data)` resolves `blobKey` → blob, `ephemeral` → the session URL, else the disk path. `poolIds(nodes)` (the sorted ids) is what `studio.poolChanged` announces; the Studio, the sequence cards and the Library's send-to-library guard all read this pool — never their own scan.

### The URL cache (`urlCache.ts`)

One object URL per blob-store key per session, shared by every tab. A key whose bytes are absent is remembered as missing (one store read, not one per tab switch) until something primes it. **URLs are never revoked** on purpose: a card's `<img>` is re-created every time it leaves LOD, a pile, or a tab, and each one needs a stable `src`; revoking on unmount would cost a storage re-read plus a new URL every time. The trade is a few MB for zero re-reads — it is why the app feels instant. Two exceptions revoke: `prime(key, blob, replace=true)` (`primePosterUrl` in the app) revokes the URL it orphans and announces `media.urlReplaced {key}` so mounted consumers (`usePosterUrl`) re-resolve instead of showing a dead URL, and bounded scratch caches release theirs (`releaseForeign`). Concurrent reads of one key share one in-flight promise; a prime racing a read wins. `media.urlMinted {key, bytes}` fires on the FIRST mint of a key. The minters outside the cache **register** their URLs (`registerForeign(scope, url, bytes)`) so `stats()` counts them: the graded thumbnails (`grade-thumb`), the browser-demo drop URLs (`platform.drop`), the browser-demo Library files (`library.browserFile`) and the Library's screenshot copy (`library.screenshot`).

### The probe cache (`probeCache.ts`, `broll-kernel/probeCache`)

Probing is deterministic, so its result — `{ meta, posterKey }` — is cached under `hash(canonicalPath|size|mtime)` in the kernel database (`src/kernel/services/kernelDb.ts`, versioned, idempotent upgrade). `enqueueProbe` asks the cache **first**: a hit whose shared poster still exists hydrates the card without creating a `<video>` (`media.probeCached`, `ingest.probed {cached: true}`, a `cache hit` line at debug level in the Terminal); a stale hit (poster gone after a partial reset) is forgotten and probed again; a miss probes, stores, and remembers; two nodes of one file dropped together share ONE in-flight probe. `meta(fileHandle)` answers across sessions through a persisted path index. Posters of dropped files are **content-keyed** — `poster:h:<hash>` — so every node of the same file shares one poster record and one URL. Where `size` / `mtime` come from: the browser `File` (browser drops), or one `stat()` IPC per file inside the probe job on Tauri (`fs:allow-stat **` is granted) — a re-drop still pays that `stat` per file, it saves the decode; **session blobs never cache** (a `blob:` URL is new every session and every re-drop — the ephemeral check runs first). Re-dropping a 500-file folder is near-instant. Key caveats: a file rewritten in place with the same length AND a preserved mtime serves the old facts until it is re-saved; symlinks are two paths, two records; a filesystem that reports no mtime keys on size alone.

### Video slots (`videoSlots.ts`)

Decoders are the scarce resource. Every mounted `<video>` reports a slot through `useVideoSlot(surface, active)` (a hook) or `acquireVideoSlot(surface)` (a release function, idempotent). The live surfaces: `canvas.hover` (the hovered asset, result and transcript cards), `canvas.fullscreen` (the fullscreen viewer), the surface each `MediaView` is given (the Inspector preview, the fullscreen node form, the Library's preview pane — `AudioView` reports the same surface for sound), `library.hover`, `docs.card` (a Documents clip card) and `studio.hover` (the Media pane). The offscreen creators: `probe` (`probe.ts`), `export` (the Library exporter), `library.screenshot`, and the Studio's `studio.preview` (up to two elements during a transition — the I17 amendment), `studio.capture` and `studio.export`. `stats().activeVideoSlots` / `peakVideoSlots` are the instrument; `videoSlotStats().bySurface` names who holds what. `MediaView` holds its slot only while it really shows a `<video>` and drops it when told to yield (`yieldSlot` — to the fullscreen viewer and to a hidden canvas tab; never to a hover preview, which would restart the clip). `tests/mediaPlane.test.ts` greps the sites.

### The grade renderer (`src/media/grade/renderer.ts`)

Colour grading adds **no decoder and no second GL context**: the ONE WebGL2 canvas app-wide is leased (`claim` / `release`) by whichever MediaView shows an effective grade and parked over the media element (the `<video>` underneath keeps decoding; the canvas paints each presented frame through the grade's LUT). `stats().gradeContexts` is the instrument — it must read 1. Graded card thumbnails are rendered by the same renderer, offscreen, into an in-memory LRU of 200 object URLs (`src/media/grade/thumbs.ts`, `THUMB_MAX`) registered as *foreign* (they show in `foreignUrls` and `gradedPosters`); eviction revokes; the blob store is never written (I16). Details in [color-pipeline.md](color-pipeline.md).

## The seven golden rules — and their instruments

1. **Bytes are written once** (blob store or disk); everything else passes keys / handles. No blob copies between slices. *Instrument:* `blobBytesEstimate`; Send-to-Library passes `mediaBlobKey` / `posterKey` references.
2. **One object URL per key per session** — every tab shares it. *Instrument:* `urls` + `media.urlMinted` (once per key).
3. **Disk video never enters JS memory for display**: `<video src=assetUrl>` streams with range requests (a Tauri runtime property); `fetch()` on media only for explicit byte work (hashing, export, the screenshot copy). *Standing exceptions, named:* see below.
4. **Events and commands carry handles, never Blobs / ArrayBuffers.** *Instrument:* `assertPayloadSerializable` on every emit in DEV.
5. **Tab switches cost zero media work**: the canvas stays mounted (`display:none`), stores + URL cache persist, probes come from the cache, the Library scans nothing on a tab switch. *Instrument:* `stats().urls` and `probeCacheMisses` must not change across a tab-switch loop (`tests/mediaPlane.test.ts` simulates five loops over 50 keys — hits only).
6. **Decoders are scarce**: one hover `<video>` per surface, one fullscreen, one preview box, and TWO `IngestQueue(2)` instances (the canvas probe queue in the controller and the Library's own poster probes) — up to four probe decoders in flight. *Instrument:* `activeVideoSlots` / `peakVideoSlots` (probes count too).
7. **Any byte duplication is a named decision** in the Decisions table below — never an accident.

### Named exceptions (rule 7)

- **The Library screenshot copy.** To read a frame of a file-served video into a canvas, the Library's screenshot `fetch()`es the clip whole (only ≤ 150 MB and ≤ 240 s) into ONE offscreen `<video>` under a blob URL — the `library.screenshot` scope, bounded to one element: the previous copy is released and its URL revoked before the next is made. Counted in `foreignUrls` / `blobBytesEstimate`. The alternative — CORS headers on Tauri asset responses — is a Rust / security change and stays an ask-first item.
- **Browser-demo session files sent to the Library.** Their bytes exist only as a session blob URL, so Send-to-Library copies them under `libmedia:<itemId>` (canvas-born and disk media pass references).
- **Content-keyed posters** (`poster:h:<hash>`) are the opposite of a copy: one poster record per file, shared by every node that shows it; per-node `poster:<nodeId>` keys stay valid for files that cannot be identified.
- **A generated clip for the Python worker** is written once to `$APPDATA/python-models/` so the worker process can read it (see the python-models plugin's docs).

## The life of one video (what does NOT happen at each arrow)

```text
generated on the canvas        bytes → `genvid:<id>` once, poster → `poster:genvid:<id>` once (genFeature; the poster is PROVEN before it is stored)
        │  no second write; the card's <video> resolves `genvid:<id>` through the URL cache (one mint)
        ▼
visible in the Studio          the kernel pool: readyVideoPool(nodes) → { handle: {src:"blob", key:"genvid:<id>"}, meta }
        │  no re-read, no re-probe: the SAME handle, the SAME cached URL; `studio.poolChanged` carries ids only
        ▼
cataloged in the Library       Send-to-Library → ONE `br_<fingerprint>` item whose
        │                      `mediaBlobKey` IS `genvid:<id>` (a reference; one record read for the fingerprint —
        │                      a user click, never a tab switch); no `libmedia:` copy; the node is stamped `libraryItemId`
        ▼
referenced by a Document line  the generator carries a `lineId`/`markId` stamp; completeness = `picked` on its takes
                               (a pure, rev-keyed index) — no media touched at all
```

Switching tabs anywhere along that path performs zero reads, zero probes, zero mints — the Media card's URL count does not move.

## Boot

`initApp` (`src/state/controller.ts`) awaits projects, then the library / docs / prompts inits (each memoizes its in-flight promise, so StrictMode, bridges and views all join one load), traces each step to the Terminal under the `boot` tag (`library ready in 12 ms`, then `app ready in … ms (no media read at boot)`), and reads **no media bytes**: blob-backed Library items resolve lazily through `useItemSrc` (the SDK's `useUrl`), and the Library's poster probes run when its tab mounts, never at boot. A store that fails to load does not brick boot: the failure is a `boot` error line, the rest of the app comes up, and that store's `init()` is retryable (its memoized promise is cleared on rejection).

## Posters

A **poster** is the still image a card, a pane or the fullscreen viewer shows before (or instead of) decoding the video. One function makes every poster in the app, `probeAndPoster` in `src/media/probe.ts`: an offscreen `<video>` (or `Image`) seeks to 1 s (10 % of a very short clip; a near-black frame is retried at a quarter of the clip), the frame is downscaled **step by step** with high-quality smoothing to a longest edge of **1280 px** (`POSTER_MAX` — never upscaled) and encoded as JPEG at **quality 0.9** (`POSTER_QUALITY`). A foreign-origin source asks for CORS only when `crossOriginFor` says so, and the 1×1 average-colour readback is guarded — a tainted canvas must never cost the poster. A generated video's poster is PROVEN before it is stored (`src/media/ensurePoster.ts`: decode the provider's thumbnail, else decode the clip's first frame locally); every card picture renders through `PosterImg` (`src/canvas/nodes/PosterImg.tsx` — on error the average colour, never a broken-image glyph, and a repair request through `src/media/repairPoster.ts`, which also sweeps every ready video card on `canvas.opened`). Graded pictures (`src/media/grade/thumbs.ts`) render at their tier's edge: 1280 for a poster, 480 for a card thumbnail (`GRADE_EDGE`). Posters are content-keyed and never regenerated on their own: **Settings → Library hygiene → Regenerate thumbnails** (`regenerateThumbnails` in the Library store) re-probes every video item; a Library card with no poster and no probe running shows a RETRY, never an endless spinner.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Bytes are written once; everything else passes a handle | a copy per feature would multiply storage and reads; the handle is the identity | Blobs in node data, events or commands |
| Blob keys are opaque and may nest; nothing splits on `:` | `poster:genvid:<id>` and `poster:h:<hash>` must stay parseable by nobody | structured keys |
| A file handle carries a canonical path (slashes, lower-cased drive letter) | one file has one id; the probe cache and `handleId` agree | raw OS paths |
| Ephemeral handles are never persisted | a `blob:` URL dies with the session | saving session URLs |
| ONE object URL per key per session, never revoked | a card's `<img>` remounts on every LOD / pile / tab change; a revoke would cost a store re-read and a new URL each time — the never-revoke rule is why the app feels instant | revoke on unmount |
| A missing key is remembered as missing | one store read per absent key per session, not one per tab switch | re-reading on every mount |
| `prime(replace=true)` revokes the orphan and announces `media.urlReplaced` | a mounted consumer must not keep a dead URL | silent replacement |
| Foreign minters register their URLs | `stats()` must count every live object URL, or the instrument lies | uncounted scratch URLs |
| The probe cache keys on `canonicalPath \| size \| mtime` in the kernel database | probing is deterministic; a re-drop of a 500-file folder must be near-instant | keying on path alone (stale facts after a rewrite); hashing the bytes (a full read) |
| A cache hit is used only while its shared poster still exists | a partial reset can wipe posters but not the cache | trusting the record |
| Posters of dropped files are content-keyed (`poster:h:<hash>`) | every node of one file shares one poster record and one URL | a poster per node |
| Session blobs never cache | a `blob:` URL is new every session | caching by URL |
| Two nodes of one file dropped together share one in-flight probe | one decode, not two | racing probes |
| Every mounted `<video>` reports a slot | the decoder count is a number you can read (`activeVideoSlots`), not a belief | trusting review |
| `MediaView` is the ONE preview box and yields its `<video>` to the fullscreen viewer and to a hidden canvas — never to a hover preview | one decoder while previewing (I17); a hidden panel must not keep decoding and driving the shared playhead; yielding to hover restarted the clip | a second preview element; pause-and-resume on hover |
| ONE WebGL2 renderer app-wide, leased by claim / release | one GL context (I17); a context belongs to its canvas, so the canvas MOVES | a canvas per MediaView; `transferControlToOffscreen` |
| Graded thumbnails are an in-memory LRU of 200 foreign URLs, never the blob store | stored bytes never change (I16); the stats count them; a thumbnail is re-renderable | writing graded posters under new blob keys |
| Foreign-origin media loads with `crossOrigin="anonymous"` only when `crossOriginFor` says so | the Tauri asset protocol sends the CORS header; without the attribute a WebGL frame is tainted; asking for CORS on the same origin breaks nothing but is wasted | proxying files through blob URLs (a full read per clip) |
| The Library screenshot copy is bounded (≤ 150 MB, ≤ 240 s, ONE element, released before the next) | a canvas can read only same-origin frames; the alternative is a Rust / security change (ask-first) | unbounded copies; CORS on asset responses without review |
| Browser-demo session files copy under `libmedia:` on Send-to-Library | their bytes exist nowhere else | losing the clip with the session |
| Canvas-born clips enter the Library as a reference (`mediaBlobKey` = `genvid:<id>`) | one record, one URL, one fingerprint read on a user click | a `libmedia:` copy per send |
| The Studio pool is the ONE kernel selector (`readyVideoPool`) | the Studio, the sequence cards and the Library guard agree on what is ready; ids-only announcements | per-consumer scans |
| The pool includes piled cards | a pile is a layout fact, not a media fact | hiding piled media |
| Sound and images ride the pool with `meta.kind` | the timelines take image clips and audio tracks; one feed | a second pool |
| Boot reads no media bytes; stores load lazily and memoize their in-flight promise | the first paint must not wait on clips; StrictMode and bridges join one load | warm-ups of every clip URL at boot |
| A store that fails to load leaves boot running | one broken store must not brick the app; `init()` is retryable | failing boot |
| Posters are 1280 px longest edge, JPEG 0.9, downscaled step by step, never upscaled | a soft thumbnail next to a sharp hover video was the complaint; stepwise scaling keeps edges clean | a 340 px cap; one-step downscale |
| The frame grab seeks to 1 s (10 % of a short clip) and retries a near-black frame at a quarter | a black lead-in must not become the poster | the first frame |
| A generated video's poster is PROVEN before storing (provider thumbnail, else a local first-frame decode) | a card must never wait on a poster that never comes | trusting the provider's thumbnail URL |
| Every card picture renders through `PosterImg` (average colour on error, repair on fail) | a broken-image glyph is never shown; a poster is never left empty | raw `<img>` tags |
| The average-colour readback is guarded | a tainted canvas must never cost the poster | letting the readback throw |
| Card thumbnails are 480 px WebP q0.8 under `thumb:<sourceKey>`, written only through `storePicture` | a card never needs the 1280 poster; one writer primes, indexes and invalidates the same way everywhere | per-site `setPoster` + `primePosterUrl`; a thumbnail per node |
| Thumbnails are encoded in a module worker (createImageBitmap resize + OffscreenCanvas), with a main-thread fallback | 400 thumbnails must not cost the pan a long task | encoding on the main thread; a new dependency |
| The thumb index is ONE key-only `listKeys("thumb:")` per session | "is it there?" must never read IndexedDB per card | a `getPoster` per card; a persisted index |
| The back-fill runs at background priority in idle slices, cards in view first, on canvas open and on `studio.poolChanged` | old canvases get thumbnails with no migration and no cost to a gesture | a load-time migration; making them at mount |
| `cardMediaOf(node)` is the one description of a card's media; a manifest without `ui.media` falls back to the media its out port carries | cards, the shell and agents must agree on what a card shows, decided by the manifest and never by a type id | per-component derivations; requiring `ui.media` before the node shell declares it |
| A card picture is ONE persistent `<img>`, swapped only after `decode()` of the new src, hidden (not unmounted) at the colour tier | a tier change, a thumbnail or a grade arriving must never paint an empty frame, and zooming back in re-uses the decoded picture | a remount per tier; `loading="lazy"`; a second element per tier |
| The settled view publishes the canvas viewport only when no gesture runs, from the committed viewport | picture tiers and visibility must never change mid-gesture | subscribing to React Flow's per-frame transform |
| Graded card pictures are rendered at the tier's edge (`GRADE_EDGE` 480 / 1280) by the `graded` job, one per frame, never while busy; the LRU key is the job key and an eviction invalidates it | a thumbnail-sized card never pays a 1280 render; the scheduler never hands out a revoked URL | one 1280 render per card effect; a separate key space for the LRU |
| The scheduler forgets a picture whose URL the cache replaced (`media.urlReplaced`) | a replaced URL is revoked; a kept answer would show a dead picture | re-reading on every mount |
| Posters are never regenerated on their own; Regenerate thumbnails is a user action | content-keyed posters are stable; a silent re-probe of a library costs decoders | auto-regeneration on load |
| A Library card without a poster and without a running probe shows a RETRY | an endless spinner hides the failure | a spinner |
| A card resolves its clip's blob URL only while hovered (`useMediaUrl(hovered ? handle : null)`) | twenty cards resolving URLs on every pan lagged a populated canvas | resolving on mount |
| Waveform peaks are cached per media URL with the size checked before any download (400 MB cap) and the decode idle-scheduled | a waveform must not stall the UI or download a huge file | decoding on demand every time |

## Reading the instruments

`system.snapshot.media` and the Processes **Media** card show the same numbers. Sanity checks: switch tabs five times → `urls` unchanged; re-drop a folder → `probeCacheHits` climbs, no `<video>` created; hover a card → `activeVideoSlots` reads 1, back to 0 on leave; a cancelled probe never leaks a slot (`probe.ts` releases in `finally`); open a graded clip → `gradeContexts` reads 1 and stays 1. When the canvas lags, read the debug HUD's `busy` cell first (JS-bound versus GPU-bound) before guessing at the media plane.
