---
name: bcv-handbook-media
description: How B-Roll Canvas moves media WITHOUT moving bytes — MediaHandle/MediaMeta/handleId, the kernel URL cache (one object URL per key per session), the probe cache (a re-drop never touches a decoder), the video-slot registry, the seven golden rules with their instruments, the life of one video across canvas/Studio/Library/Documents, and the named exceptions; use when displaying, probing, passing or counting media.
---

# The media plane

**The user's requirement, verbatim intent:** *videos already loaded are not re-read just because tabs change.* Until Phase 5 that was true by discipline; now it is true by law, with instruments you can read (`system.snapshot.media`, the **Media** card in Processes).

## Handles, not bytes

Bytes live in exactly one place — the shared blob store (`getStorage().setPoster(key, blob)`, historically named after posters, holds every generated image, clip, poster and prompt image) or a file on disk. Everything else passes a **handle**:

| Handle | Example | Meaning |
| --- | --- | --- |
| `{ src: "blob", key }` | `{ src: "blob", key: "genvid:genvid_abc" }` | bytes in the blob store; the key is opaque and may nest (`poster:genvid:<id>`, `poster:h:<hash>`) |
| `{ src: "file", path }` | `{ src: "file", path: "C:\\clips\\a.mp4" }` | on disk; plays through the Tauri asset protocol (`fileUrl`), never read into memory for display |
| `{ src: "ephemeral", url }` | `{ src: "ephemeral", url: "blob:http://…" }` | browser-demo session blob; dies on reload — never persist these |

`handleId(h)` = `<src>:<locator>` is the stable map key. `MediaMeta` (`kind`, `durationSec`, `width`, `height`, `avgColor`, `posterKey`, `contentHash`) travels beside a handle, never inside it. `src/kernel/protocol/media.ts` owns the shapes.

## The service (`src/kernel/media/`)

```ts
import { mediaService } from "src/kernel/media/mediaService";
await mediaService.url(h);        // blob → the cached object URL · file → fileUrl(path) · ephemeral → the url
await mediaService.posterUrl(h);  // poster: keys as-is · poster:<key> for stored clips · the probe cache for files
await mediaService.meta(h);       // facts from the probe cache (files); null when never probed
mediaService.stats();             // { urls, blobBytesEstimate, foreignUrls, probeCacheHits, probeCacheMisses, urlCacheHits, urlCacheMisses, activeVideoSlots, peakVideoSlots }
```

The kernel may import neither `storage/` nor `platform/`, so the two app things it needs are **injected** at module evaluation by `src/media/mediaWiring.ts`: `readBlob(key)` (= the blob store read) and `fileUrl(path)` (= `toMediaSrc`). `posterUrls.ts` imports that wiring, so every existing `usePosterUrl` consumer is wired for free.

### The URL cache (`urlCache.ts`)

One object URL per blob-store key per session, shared by every tab. A key whose bytes are absent is remembered as missing (one store read, not one per tab switch) until something primes it. **URLs are never revoked** on purpose: a card's `<img>` is re-created every time it leaves LOD, a pile, or a tab, and each one needs a stable `src`; revoking on unmount would cost a storage re-read plus a new URL every time. The trade is a few MB for zero re-reads — it is why the app feels instant. Two exceptions revoke: `primePosterUrl(key, blob, replace=true)` revokes the URL it orphans and announces `media.urlReplaced {key}` so mounted consumers (`usePosterUrl`) re-resolve instead of showing a dead URL, and bounded scratch caches release theirs. Concurrent reads of one key share one in-flight promise. `media.urlMinted {key, bytes}` fires on the FIRST mint of a key. The four minters outside the cache (the editor's un-taint copy, the browser-demo file URLs, the two drop URLs, the screenshot scratch video) **register** their URLs so `stats()` counts them.

### The probe cache (`probeCache.ts`, `broll-kernel/probeCache`)

Probing is deterministic, so its result — `{ meta, posterKey }` — is cached under `hash(canonicalPath|size|mtime)` in the kernel database (`src/kernel/services/kernelDb.ts`, versioned, idempotent upgrade). `enqueueProbe` asks the cache **first**: a hit whose shared poster still exists hydrates the card without creating a `<video>` (`media.probeCached`, `ingest.probed {cached: true}`, a `cache hit` line at debug level in the Terminal); a stale hit (poster gone after a partial reset) is forgotten and probed again; a miss probes, stores, and remembers; two nodes of one file dropped together share ONE in-flight probe. `meta(fileHandle)` answers across sessions through a persisted path index. Posters of dropped files are **content-keyed** — `poster:h:<hash>` — so every node of the same file shares one poster record and one URL. Where `size`/`mtime` come from: the browser `File` (browser drops), or one `stat()` IPC per file inside the probe job on Tauri (`fs:allow-stat **` is granted) — a re-drop still pays that `stat` per file, it saves the decode; **session blobs never cache** (a `blob:` URL is new every session and every re-drop — the ephemeral check runs first). Re-dropping a 500-file folder is near-instant. Key caveats: a file rewritten in place with the same length AND a preserved mtime serves the old facts until it is re-saved; symlinks are two paths, two records.

### Video slots (`videoSlots.ts`)

Decoders are the scarce resource. Every mounted `<video>` reports a slot: the six live sites (`AssetNode` hover, `GenVideoNode` hover, the legacy `Fullscreen` src form, **`MediaView`** — the Inspector preview, the node fullscreen and, since FP1-6, the Library's preview pane — the Library hover card, the Documents clip card — through `useVideoSlot(surface, active)`; FP1-6 deleted the Library editor's own `<video>` and its same-origin scrubbing copy) and the offscreen creators (`probe.ts`, `exporter.ts`, the screenshot scratch element). `stats().activeVideoSlots` is trustworthy: the canvas no longer mounts the Library editor at all (FP1-2 — the Inspector's MediaView shows the selection, and it YIELDS to the fullscreen viewer and to the Library editor inside the canvas Library panel (the left dock's Library panel since FP1-4); a card's hover preview may briefly add a second decoder, exactly as hover cards always could — the preview is not interrupted for it); the Library tab and the Documents embed mount their own editor.

### The grade renderer (FP1-3, `src/media/grade/renderer.ts`)

Colour grading adds **no decoder and no second GL context**: the ONE WebGL2 canvas app-wide is leased by whichever MediaView shows an effective grade and parked over the media element (the `<video>` underneath keeps decoding; the canvas paints each presented frame through the grade's LUT). `stats().gradeContexts` is the instrument — it must read 1. Graded card thumbnails are rendered by the same renderer, offscreen, into an in-memory LRU of 200 object URLs registered as *foreign* (they show in `foreignUrls` and `gradedPosters`); eviction revokes; the blob store is never written (I16). Details in `color-pipeline.md`.

## The seven golden rules — and their instruments

1. **Bytes are written once** (blob store or disk); everything else passes keys/handles. No blob copies between slices. *Instrument:* `blobBytesEstimate`; Send-to-Library passes `mediaBlobKey`/`posterKey` references.
2. **One object URL per key per session** — every tab shares it. *Instrument:* `urls` + `media.urlMinted` (once per key).
3. **Disk video never enters JS memory for display**: `<video src=assetUrl>` streams with range requests (a Tauri runtime property); `fetch()` on media only for explicit byte work (hashing, export). *Standing exception, named:* see below.
4. **Events and commands carry handles, never Blobs/ArrayBuffers.** *Instrument:* `assertPayloadSerializable` on every emit in DEV.
5. **Tab switches cost zero media work**: the canvas stays mounted (`display:none`), stores + URL cache persist, probes come from the cache, the Library scans nothing on a tab switch. *Instrument:* `stats().urls` and `probeCacheMisses` must not change across a tab-switch loop (`tests/mediaPlane.test.ts` simulates five loops over 50 keys).
6. **Decoders are scarce**: one hover `<video>` per surface, one fullscreen, one editor, and TWO `IngestQueue(2)` instances (the canvas probe queue in the controller and the Library's own poster probes) — up to four decoders in flight. *Instrument:* `activeVideoSlots` / `peakVideoSlots` (probes count too).
7. **Any byte duplication is a named decision** in chapter 17 — never an accident.

### Named exceptions (rule 7)

- **The Library editor un-taint copy.** The editor `fetch()`es a file-served video ≤ 80 MB / ≤ 240 s whole and replays it from a blob URL so screenshots can read the canvas (`LibraryView.tsx useSameOriginSrc`). Counted in `foreignUrls`/`blobBytesEstimate`. The alternative — CORS headers on Tauri asset responses — is a Rust/security change and stays an ask-first item.
- **Browser-demo session files sent to the Library.** Their bytes exist only as a session blob URL, so Send-to-Library copies them under `libmedia:` (canvas-born and disk media pass references).
- **Content-keyed posters** (`poster:h:<hash>`) are the opposite of a copy: one poster record per file, shared by every node that shows it; old per-node `poster:<nodeId>` keys stay valid.

## The life of one video (what does NOT happen at each arrow)

```text
generated on the canvas        bytes → `genvid:<id>` once, poster → `poster:genvid:<id>` once (genFeature)
        │  no second write; the card's <video> resolves `genvid:<id>` through the URL cache (one mint)
        ▼
visible in Studio (LIVE since Phase 9: ctx.media.pool())    the kernel pool: readyVideoPool(nodes) → { handle: {src:"blob", key:"genvid:<id>"}, meta }
        │  no re-read, no re-probe: the SAME handle, the SAME cached URL; `studio.poolChanged` carries ids only
        ▼
cataloged in the Library       Send-to-Library / double-click → ONE `br_<fingerprint>` item whose
        │                      `mediaBlobKey` IS `genvid:<id>` (a reference; one record read for the fingerprint —
        │                      a user click, never a tab switch); no `libmedia:` copy; the node is stamped `libraryItemId`
        ▼
referenced by a Document line  the generator carries a `lineId`/`markId` stamp; completeness = `picked` on its takes
                               (a pure, rev-keyed index) — no media touched at all
```

Switching tabs anywhere along that path performs zero reads, zero probes, zero mints — the Media card's URL count does not move.

## Boot

`initApp` awaits projects, then the library/docs/prompts inits (each memoizes its in-flight promise, so StrictMode, bridges and views all join one load), traces each step to the Terminal (`[boot] library ready in 12 ms`), and reads **no media bytes**: the old warm-ups (every clip URL, every prompt image) are gone, blob-backed Library items resolve lazily through `useItemSrc` (and only while hovered), and the Library's poster probes run when its tab mounts, never at boot. A store that fails to load does not brick boot: the failure is a `boot` error line, the rest of the app comes up, and that store's `init()` is retryable (its memoized promise is cleared on rejection).

## Reading the instruments

`system.snapshot.media` and the Processes **Media** card show the same numbers. Sanity checks: switch tabs five times → `urls` unchanged; re-drop a folder → `probeCacheHits` climbs, no `<video>` created; hover a card → `activeVideoSlots` reads 1, back to 0 on leave; a cancelled probe never leaks a slot (`probe.ts` releases in `finally`).

## Posters (FP2-0)

A **poster** is the still image a card, a pane or the fullscreen viewer shows before (or instead of) decoding the video. One function makes every poster in the app, `probeAndPoster` in `src/media/probe.ts`: an offscreen `<video>` (or `Image`) seeks to 1 s (10 % of a very short clip; a near-black frame is retried at a quarter of the clip), the frame is downscaled **step by step** with high-quality smoothing to a longest edge of **1280 px** (`POSTER_MAX` — never upscaled) and encoded as JPEG at **quality 0.9**. Until FP2-0 the cap was 340 px at 0.72, which is why thumbnails looked soft next to the hover video. A foreign-origin source asks for CORS only when `crossOriginFor` says so, and the 1×1 average-colour readback is guarded — a tainted canvas must never cost the poster. Graded thumbnails (`src/media/grade/thumbs.ts`) render at the same cap. Posters are content-keyed and never regenerated on their own: **Settings → Library hygiene → Regenerate thumbnails** re-probes every video item of an older library.
