# Phase 5 — The Media Plane — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make "videos already loaded are never re-read just because tabs change" true **by law, with instruments**: one URL cache the kernel owns and counts, a probe cache that makes re-dropping 500 files near-instant without touching a decoder, a registry that counts every mounted `<video>`, references instead of byte copies between canvas and Library, a boot that awaits the slice stores once, and the complete story written down.

**Architecture:** `src/kernel/media/` is DOM-free and store-free like the rest of the kernel — it never imports `storage/`, `platform/` or React, so the two things it needs from the app (`readBlob(key)` and `fileUrl(path)`) are **injected** at wiring (`src/media/mediaWiring.ts`, module evaluation). `posterUrls.ts` keeps every export as a thin shim over the kernel cache, so no call site changes. The probe cache is a new `broll-kernel` IndexedDB (`kernel/services/kernelDb.ts`, versioned, idempotent upgrade) keyed by `path|size|mtime`; posters for dropped files become **content-keyed** (`poster:h:<hash>`) so a re-drop reuses bytes and URL alike. Instruments — `media.urlMinted`, `media.probeCached`, `studio.poolChanged`, `MediaService.stats()` — feed the Processes tab and `system.snapshot`.

**Tech Stack:** TypeScript 5.9 strict, zod 4.5, vitest 4 (Node 24 — `URL.createObjectURL` EXISTS and returns `blob:nodedata:` URLs; tests spy on it to count mints), `idb` (already a dependency), `fake-indexeddb`. No new dependencies.

**Spec:** [docs/BCV_PLATFORM_PROMPT.md](../../BCV_PLATFORM_PROMPT.md) — "Phase 5 — The Media Plane" (P5.1–P5.5 + Gate, v2.1). Pre-flight: [docs/BCV_PREFLIGHT.md](../../BCV_PREFLIGHT.md) §B5 (all twelve rows folded in; line numbers re-harvested 2026-08-29 — see "Harvest corrections").

## Harvest corrections (facts that differ from the spec / pre-flight text)

- **Node 24 has `URL.createObjectURL`** — `makeObjectUrl` returns a real URL in vitest, not `null`. The gate spies on it (mint counting) instead of stubbing it into existence.
- **`fs:allow-stat` is already granted for `**`** (`src-tauri/capabilities/default.json:20-26`) — the per-file `stat()` needs no capability change (no ask-first).
- `ingestStats()` already exists (Phase 4). `canvasBridge` lives at `src/library/canvasBridge.ts`. `LinesNav` lives at `src/canvas/LinesNav.tsx`.
- `getStorage()`'s `db()` opens a NEW IndexedDB connection on every call (`storage.ts:39-47`) — the only non-memoized opener.
- The Library's own probe cache is "an item with a `posterKey` is never re-probed" (`libraryStore.ts:124`), persisted on the `br_…` item — P5.2 targets the canvas path only.
- The editor can be mounted **three** times (canvas-wrap `LibraryEditor` + Library tab `<Editor/>` + the Documents embed) — all reading the same `editingId`.
- Both librarification doors read the whole clip record anyway (`getPoster` returns the full `ArrayBuffer`); "a 256 KB read" is the hash input, not the IDB read.
- The three slice `init()`s guard on `ready` (state), never on an in-flight promise; `useLibrary.init` warms one full-clip URL per `mediaBlobKey`, `usePrompts.init` one per prompt image.

## Global Constraints

- **Kernel folder rule:** `src/kernel/media/`, `src/kernel/services/` import only `zod`, `idb`, `../protocol/*`, `../events/*`, `../../utils/*`; `tests/kernelImports.test.ts` already whitelists `../media/urlCache` and rejects `../../media/posterUrls`.
- **Never-revoke stays for blob-store keys** — it is why the app feels instant. Only orphans (`replace=true`) and bounded scratch caches revoke.
- **No persisted-shape change:** `SCHEMA_VERSION` stays 4. `posterKey` is an opaque string, so `poster:h:<hash>` needs no migration; old `poster:<nodeId>` keys stay valid. `DroppedFile` gains two OPTIONAL fields (interface + zod mirror).
- **Payload rule:** events carry keys/handles/ids — never Blobs (`assertPayloadSerializable` guards it; `media.urlMinted` payload = `{ key, bytes }`).
- **Money paths, data deletion, security untouched** except the spec-mandated factory-reset list (G5, flagged) — no Rust change (G6).
- **`flowEngine.test.ts`, `correlation.test.ts`, `canvasEvents.test.ts`, `runs.test.ts` stay byte-identical-green.**
- **Commit format** `phase-5: <what> (<why>)`; every commit through the husky hook; gate = `bash scripts/verify.sh`.
- **Docs currency (I14):** `docs/handbook/media-plane.md` written in full (seven rules + life-of-one-video with "what does NOT happen"), `events.md` rows, chapter 08 → the service (+ its stale numbers), chapters 01/04/11/14/16/17, skills, CHANGELOG.

## Decisions needing your go (veto any)

| # | Decision | Why |
| --- | --- | --- |
| G1 | `src/kernel/media/urlCache.ts` = the memoization (map + inflight + mint + stats + `media.urlMinted`) with **injected** `readBlob(key)` / `fileUrl(path)`; `posterUrls.ts` keeps `getPosterUrl`/`peekPosterUrl`/`primePosterUrl`/`usePosterUrl` as shims over it. Wiring in `src/media/mediaWiring.ts` at module evaluation (imported by `posterUrls.ts` itself, so every existing importer wires it). | The kernel may import neither `storage/` nor `platform/` (§4); zero call-site churn (7 hook consumers, 5 primers). |
| G2 | `primePosterUrl(key, blob, replace=true)` **revokes** the orphaned URL; the three foreign never-revoked minters (`editorBlobCache`, `browserUrls`, the two `platform.ts` drop URLs) **register** with the cache (`registerForeignUrl(scope, url, bytes)`) so `stats()` counts them; `shotVidCache` is bounded to ONE offscreen `<video>` (the previous one is released and its URL revoked). | Pre-flight rows 7 and 9; the offscreen-video-per-src map is a decoder leak. |
| G3 | Ingest posters become **content-keyed and shared**: `poster:h:<hash(path|size|mtime)>` (rule 7: bytes written once, every node of the same file points at them; nothing GCs posters today; old per-node keys stay valid). | The P5.2 blocker (a) — a re-dropped file gets a new node id, so a per-node poster can never be a cache hit. |
| G4 | Probe cache key = canonical `path` + `size` + `mtime` hashed with a synchronous 64-bit string hash; record `{ meta: MediaMeta, posterKey }` in `broll-kernel/probeCache`. `DroppedFile.size?`/`lastModified?` are OPTIONAL: the browser `File` fills them at the two drop sites; on Tauri a `stat()` runs **inside the probe job** (so 500 placeholders still appear instantly and stats happen two at a time); `ephemeral` files never cache. `enqueueProbe` consults the cache first — a hit hydrates without creating a `<video>` and emits `media.probeCached`. | P5.2 (b); spec-named IPC per file, placed where it does not delay the grid. |
| G5 | `src/kernel/services/kernelDb.ts`: `KERNEL_DB_VERSION = 1`, `openKernelDb()` memoized, `upgrade(db, old)` idempotent (Phases 7/8/10/12 add stores here). `broll-kernel` **and** the already-missed `broll-prompts` join the factory-reset list; the reset closes the memoized connections first and treats `onblocked` as a failure (today it silently "succeeds"). | Spec P5.2 verbatim. **Flagged:** this widens what "Factory reset" deletes — to the app's own derived cache and its prompt library, both of which the button already claims to wipe. |
| G6 | Rule 3's standing violation (the editor `fetch()`es file-served videos ≤ 80 MB whole to un-taint its canvas) becomes a **named rule-7 exception** in the handbook and chapter 17 with its bound (80 MB / 240 s) and its counter (`blobBytesEstimate`). The alternative — CORS headers on Tauri asset responses — is a Rust/security change and stays an **ask-first** item for a later phase. | Pre-flight row 8; no security-posture edit without your say. |
| G7 | `src/kernel/media/videoSlots.ts` (acquire/release/count per surface) + `useVideoSlot(surface, active)` in `src/media/`, applied at the six live `<video>` sites; the probe/export offscreen creators report too. The editor double mount is fixed by rendering `LibraryEditor` in the canvas-wrap **only while `view === "canvas"`** (the Library tab and the Documents embed already mount their own). | `activeVideoSlots` is worthless until one clip means one `<video>`. |
| G8 | Library ← Canvas passes **references**: `canvasBridge.sendToLibrary` hands `mediaBlobKey`/`posterKey` (not Blobs) and `ingestExternal` accepts them — canvas-born items point at `genvid:`/`poster:genvid:`/`poster:h:` keys, no `libmedia:`/`libposter:` copy. Both doors identify a clip by `fingerprintBlob` of the stored bytes (one record read per librarification — a user click, never a tab switch), so one clip is one `br_…` item. Rule-7 note for Phase 12: library items are GC roots for the keys they reference. | Pre-flight row 3; `openMediaEditor` already points at the same keys — this makes the other door agree. |
| G9 | `initApp` awaits `useLibrary/useDocs/usePrompts.init()` (each memoizing its in-flight promise) **before** `setReady`, with a `[boot]` trace in the Terminal; `enterProject` awaits `pruneCanvasRoots` after that. The two eager warm-ups are **dropped**; the two consumers that relied on the sync peek (the Library hover `<video>` and the editor stage for blob-backed items) resolve lazily through `usePosterUrl`. Boot reads zero clips. | Pre-flight row 10; the Library no longer subscribes to nothing — no storage scan on any tab switch (documented as rule 5's proof). |
| G10 | Documents completeness = a pure `completenessIndex(nodes, doc)` in `src/docs/completeness.ts` (inputs: `picked`/`liked` on results of stamped generators + `mark.clip`), recomputed only when the canvas `rev` changes; `LinesNav` reads it. **Live-canvas-only** — cross-canvas needs a project-wide scan and is deferred (logged). | Pre-flight row 4; the "done" fold is a two-pass selector on every store emission today. |
| G11 | Studio pool = kernel selector `readyVideoPool(nodes)` in `src/kernel/media/pool.ts` (`status === "ready"`, `genVideo` or `asset` with `kind:"video"`; **stacked pile members included** — a pile is layout, not media; handle = `blobKey` → blob, `ephemeral` → url, else file) → `MediaHandle[]` + meta; `studio.poolChanged` (new `EVENT_NAMES` entry, throttled 100 ms per canvas, ids only) from a `canvasStore` subscription when the id set changes; `FlowCanvas`'s context-menu predicate and `library.sendNodeToLibrary`'s guard reuse it. | P5.4.3 / P9.1; three near-duplicate predicates exist today. |
| G12 | `MediaService` (`src/kernel/media/mediaService.ts`): `url(h)`, `posterUrl(h)` (blob handles: the `poster:` convention for `genvid:`, the probe cache for files), `meta(h)` (probe cache), `stats()` = `{ urls, blobBytesEstimate, probeCacheHits, probeCacheMisses, activeVideoSlots }`; exposed as `system.snapshot.media` and a **Media** card in the Processes tab. | P5.1 + the gate's "Processes tab shows media counters". |
| G13 | `storage.ts` memoizes its `openDB` promise per adapter instance. | One connection instead of one per `setPoster` — a 500-file drop opens 1,000+ today. |

## File map

| Action | Path | Responsibility |
| --- | --- | --- |
| create | `src/kernel/services/kernelDb.ts` | `KERNEL_DB_VERSION`, `openKernelDb()`, idempotent `upgrade`, `probeCache` store, `closeKernelDb()` |
| create | `src/kernel/media/urlCache.ts`, `videoSlots.ts`, `probeCache.ts`, `pool.ts`, `mediaService.ts`, `index.ts` | the media plane |
| create | `src/media/mediaWiring.ts` | injects `readBlob` (= `getStorage().getPoster`) and `fileUrl` (= `toMediaSrc`) |
| modify | `src/media/posterUrls.ts` | shims + the React hook only |
| create | `src/media/useVideoSlot.ts` | the hook over the registry |
| modify | `src/canvas/nodes/AssetNode.tsx`, `GenVideoNode.tsx`, `src/media/Fullscreen.tsx`, `src/library/LibraryView.tsx` (×2 + `shotVidCache` + `editorBlobCache` + lazy blob src), `src/docs/DocsView.tsx`, `src/media/probe.ts`, `src/library/exporter.ts` | slot reports, bounded scratch cache, foreign-URL registration |
| modify | `src/BrollCanvasApp.tsx` | `LibraryEditor` only while `view === "canvas"` |
| modify | `src/types.ts`, `src/commands/schemas.ts`, `src/platform/platform.ts` | `DroppedFile.size?`/`lastModified?` |
| modify | `src/state/controller.ts` | cache-first `enqueueProbe` (stat inside the job, `poster:h:` keys, `media.probeCached`, hits/misses), `initApp` awaits + boot trace, `enterProject` awaits prune |
| modify | `src/library/canvasBridge.ts`, `libraryStore.ts` (`ingestExternal` refs, memoized init, no warm-up), `libraryFs.ts` (`browserUrls` registered), `src/canvas/openMediaEditor.ts` (shared identity) | references + one identity |
| modify | `src/docs/docsStore.ts`, `src/prompts/promptsStore.ts` | memoized init; prompts warm-up dropped |
| create | `src/docs/completeness.ts`; modify `src/canvas/LinesNav.tsx` | the index |
| modify | `src/kernel/protocol/events.ts` (`studio.poolChanged`), `src/state/canvasStore.ts` (pool subscription), `src/canvas/FlowCanvas.tsx`, `src/commands/defs/bridges.ts` | the pool |
| modify | `src/commands/kernelWiring.ts`, `src/kernel/kernel.ts`, `src/commands/schemas.ts`, `src/processes/ProcessesView.tsx`, `src/docs/SettingsView.tsx`, `src/storage/storage.ts` | `media:` in the snapshot, the Media card, the reset list, the memoized open |
| create | `tests/mediaPlane.test.ts` | URL memoization (spy on `createObjectURL`), tab-switch loop invariance, revoke-on-replace, probe cache hit skips the injected probe fn + zero misses on a re-drop, content-keyed poster sharing, `handleId` stability, stats, video-slot counting, pool selector + `studio.poolChanged`, completeness index, memoized inits (two concurrent calls → one load), kernelDb idempotent upgrade, references-not-copies on Send-to-Library, the reset list names every DB |
| modify | docs: `docs/handbook/media-plane.md` (full), `events.md`, ch01/04/08/11/14/16/17, skills, CHANGELOG | I14 |

## Tasks

1. **kernelDb + storage memoization + reset list** (G5, G13) — tests: idempotent upgrade across two opens; reset list equals the set of DB names in `src/`.
2. **urlCache + shims + wiring** (G1, G2 part) — tests: memoization, `media.urlMinted` once per key, revoke on replace, stats.
3. **MediaService + video slots + double-mount fix + scratch caches** (G2, G7, G12) — tests: slot counting, `stats().activeVideoSlots`, foreign registration.
4. **Probe cache + content-keyed posters + DroppedFile fields** (G3, G4) — tests: hit skips probe fn, misses counted, re-drop of N files → N hits and zero decoder work, shared poster key.
5. **References not copies + one identity** (G8) — tests: `ingestExternal` with keys stores no `libmedia:`; both doors yield one item id for one clip.
6. **Boot: memoized inits, awaited, no warm-ups, trace** (G9) — tests: concurrent inits load once; `initApp` resolves with all three ready; zero `getPoster` reads during init.
7. **Completeness index** (G10) — tests: pure function cases; `rev`-keyed recompute.
8. **Studio pool + event** (G11) — tests: selector cases incl. stacked + blob-backed assets; `studio.poolChanged` ids only, throttled.
9. **Instruments: `system.snapshot.media`, Processes Media card, tab-switch invariance proof** (G12) — tests: `stats().urls` unchanged across a simulated 5× tab loop.
10. **Docs currency** (P5.5, I14).

## Gate
`npm run check` per commit; `bash scripts/verify.sh` → `PASS: gate green`. Manual: switch through all tabs 5× → the Media card's URL count unchanged, zero probe misses; re-drop a folder → cache hits in the Terminal, cards ready near-instantly; hover/fullscreen/editor → `activeVideoSlots` reads 1 at a time; Send-to-Library → no new `libmedia:` key; boot trace lists the four inits with ms.
