# Chapter 16 — Glossary: every term in this guide, in one line each

> **Read this after:** any chapter, whenever a word is unclear. **Time to read:** use it as a dictionary, not a chapter.
>
> Each entry: **term** — plain-words definition. *(chapter where it is explained in depth)*. Terms in `backticks` are real names from the code.

## Four words that mean two things (watch out)

- **canvas** — (1) the app's infinite pannable surface drawn by React Flow (chapter 05); (2) the HTML `<canvas>` element, a bitmap you draw on from JavaScript, used for posters, the fake generator and the clip exporter (chapters 08, 09, 11). When a chapter says "a `<canvas>`" with angle brackets, it means (2).
- **hook** — (1) a React function whose name starts with `use` (`useEffect`, `useApp`); (2) in the Documents tab, a script HOOK is the opening line of a video. Chapter 12 says "React hook" when it means (1).
- **node** — (1) one box/card on the canvas (React Flow node); (2) **Node.js**, the program that runs JavaScript outside a browser and powers the build tools. The app itself never runs on Node.js.
- **bundle** — (1) the optimized JS/CSS files Vite produces (`dist/`); (2) Tauri's step that wraps the `.exe` into an installer (`.msi`). (3) since Phase 8, a PLUGIN bundle: the ONE self-contained ES module `ui/bundle.js` an installed plugin ships.

---

## A

- **ACL (access control list)** — the general name for "who may do what". Tauri's capability file is its ACL. *(03)*
- **action (store action)** — a function inside a store that changes the store's data, e.g. `setView("library")`. *(01, 04)*
- **action log** — the kernel's ring of the last 200 commands (id, name, source, duration, ok/error, params). The Terminal's *Actions* chip renders it; `terminal.clear` never empties it. *(17)*
- **adapter** — an object that implements an agreed list of functions (an interface) so callers do not care which technology is behind it. `StorageAdapter` is the interface; `IdbStorage` is the IndexedDB adapter. *(04)*
- **agent gateway** — the tiny HTTP server inside the app's Rust process (Phase 10, `src-tauri/src/gateway.rs`) that lets external agents read state and dispatch commands over localhost. Every route but `/health` needs the per-launch bearer token. *(03, 17; handbook agent-gateway.md)*
- **`ArrayBuffer` / `Uint8Array`** — raw bytes in JavaScript. `ArrayBuffer` is the block of memory; `Uint8Array` is a view of it as numbers 0–255. Posters are stored as `ArrayBuffer` in IndexedDB. *(03, 04, 08)*
- **aspect (ratio)** — the width-to-height shape of an image/video: `"16:9" | "4:3" | "1:1" | "3:4" | "9:16"` (type `Aspect` in `types.ts`). *(05, 10)*
- **asset (asset node)** — a dropped or imported media card; node type `"asset"`, data shape `AssetNodeData`. *(05, 07)*
- **asset protocol** — Tauri's special URL scheme that lets the webview load a file from disk. On Windows the URL looks like `http://asset.localhost/C%3A%5Cclips%5Ca.mp4`. `convertFileSrc(path)` makes such a URL. Enabled with scope `**` in `tauri.conf.json`. *(03, 08)*
- **async / await / Promise** — a Promise is "a value that will arrive later"; `await` pauses the current function until it arrives while the rest of the page keeps running; `async` marks a function that returns a Promise. Every Tauri call and every IndexedDB call returns one. *(04, 09)*
- **autosave** — `controller.ts` saves the open canvas to IndexedDB 500 ms after the last change (debounced on `rev`). *(04)*
- **availability probe** — the small function app code injects into the command bus so it can answer "is a project open? is a canvas open?" without the kernel reading a store (`canvasOpen` = project open AND `canvasStore.id !== null`). *(17)*
- **average color sampling** — drawing a poster onto a 1×1-pixel `<canvas>` and reading that one pixel; the browser averages all pixels for you. Used for LOD rectangles and the minimap (`avgColor`). *(08)*

## B

- **batch** — all the result cards produced by ONE Run click (they share a `batchId`); also the setting "how many per run" (1–4, type `Batch`). *(10)*
- **bearer token** — a password sent in an HTTP `Authorization: Bearer <value>` header. The agent gateway mints a fresh one (uuid v4) every launch; it lives only in Settings → Agent and never in a log, event or store. *(17; handbook agent-gateway.md)*
- **bezier path / straight path** — a smooth S-curve / a straight line; React Flow's `getBezierPath` / `getStraightPath` return an SVG path string plus the mid-point. *(05)*
- **blob** — a chunk of raw bytes in browser memory (an image, a video) with a MIME type but no name or path. Can be saved in IndexedDB and shown through an object URL. *(01, 08)*
- **blob store / posters store / blob key** — the `posters` object store inside the `broll-canvas` IndexedDB database. Despite its name it holds any bytes (thumbnails, generated images/videos, library media, prompt images); each caller uses a key prefix (`poster:`, `genimg:`, `genvid:`, `libposter:`, `libmedia:`, `promptimg:`). A *blob key* is the string name of one stored blob. Reached through `getStorage().getPoster/setPoster/deletePoster`. *(04, 08, 14)*
- **bounded concurrency** — "at most N at the same time". N = 2 for thumbnail probes and for generation jobs. *(08, 09)*
- **bridge** — a function whose whole job is to move data from one tab's store into another (e.g. `sendToLibrary`, `sendPromptImageToCanvas`, `canvasBuilder`). *(14)*
- **b-roll** — the extra footage cut into a video to illustrate what is being said. The app generates and organizes it. *(01)*
- **b-roll mark** — a highlighted sub-string of a script line, stored as `BrollMark` in `DocLine.brolls` with `start`/`end` character offsets. *(12)*
- **build script (`build.rs`)** — a tiny Rust program cargo runs before compiling the crate (Tauri uses it to embed resources). *(02)*
- **bundler** — one program that reads all source files and their imports and writes a few combined, minified files a browser can load fast. Vite is the bundler here. *(02)*

## C

- **callback** — a function you hand to someone else so they can call you back later (`onStatus`, `onPhase`). *(09)*
- **canvas 2D / `drawImage` / `toBlob`** — the drawing API of the HTML `<canvas>` element: `ctx.drawImage(video, 0, 0, w, h)` copies a frame; `canvas.toBlob(cb, "image/jpeg", 0.72)` encodes it as JPEG bytes. *(08)*
- **canvas root** — a virtual Library "directory" whose path is `canvas://<canvasId>`; clips sent from a canvas file under it. *(11, 14)*
- **`CanvasDoc` / `CanvasMeta`** — the JSON shape of one saved canvas (`schemaVersion, id, name, viewport, nodes, edges, updatedAt, projectId`) / the light version for the tab strip. *(04)*
- **capability / permission** — Tauri 2's allow-list: `src-tauri/capabilities/default.json` lists which commands (e.g. `fs:allow-read-dir`) the window may call on which paths. A call not allowed here is refused. *(03)*
- **capacity (port)** — how many edges a port may hold: `1` (the next connection replaces the previous edge — the two frame slots) or `"many"`. Decided in one place, `capacityConflicts` → `{ duplicate, evict }`. *(05, 17)*
- **`captureStream()`** — turns whatever is drawn on a `<canvas>` into a live video stream, like pointing a camera at it. *(09, 11)*
- **capture phase** — `addEventListener(type, fn, true)`: the listener runs on the way *down* from `window`, before normal listeners. Overlays use it to grab a key before the global shortcuts. *(06, 15)*
- **caret / selection / range** — the blinking text cursor / the highlighted span (`window.getSelection()`). *(12)*
- **cargo** — Rust's package manager and build tool (npm + compiler in one). `Cargo.toml` lists Rust dependencies; `Cargo.lock` pins versions. *(02)*
- **char offset** — a character position counted from the start of a string (0-based). *(12)*
- **chrome (UI chrome)** — the frame of bars, buttons and panels around the main content (here: around the React Flow surface). *(06)*
- **`ClipboardItem`** — the browser API for putting a non-text thing (a PNG) on the clipboard. *(13)*
- **command** — a named, schema-checked function the kernel runs on someone's behalf (`canvas.undo`, `gen.run { genId }`). Since Phase 2 every user-initiated mutation is a command; humans reach them through buttons and keys, agents through the gateway. *(07, 17)*
- **command (Tauri command)** — a Rust function marked `#[tauri::command]` the page may call by name over IPC. This app has exactly one: `env_var`. *(03)*
- **command bus** — the kernel module (`src/kernel/commands/bus.ts`) that owns the registry and runs `dispatch()`: look the name up, check availability, validate the params with zod, run the handler, answer with a value (`ok: true/false`), log it. *(17)*
- **command palette** — the `Ctrl+K` overlay listing every registered command (fuzzy search; Enter runs a parameter-less one). Works on every tab. *(15, 17)*
- **compact graph** — the agent view of the open canvas returned by `graph.get`: nodes with whitelisted data fields, edges as ids with kind/slot — never React Flow internals or bytes. *(17)*
- **component** — a React function that returns a piece of screen (JSX). React calls it again whenever its inputs change. *(01, 04)*
- **concurrency** — how many jobs may run at once (from `flowConfig`, default 2). *(09)*
- **connection (React Flow)** — what React Flow hands us when the user drags a line between handles: `{ source, sourceHandle, target, targetHandle }`. *(05)*
- **connection verdict** — the registry's answer to "may this connection be made?": `connectionVerdict(source, target, targetHandle, sourceHandle?)` → `{ valid, reason, kind, targetHandle, slot }`. `isValidConnection` is `.valid`; `buildEdgeForConnection` turns a valid verdict into the edge. *(05, 17)*
- **content-addressed id** — an id derived from the bytes of the thing: `br_` + first 16 hex chars of the fingerprint. Same bytes anywhere ⇒ same id. *(11)*
- **`contentEditable`** — an HTML attribute that makes a normal `<div>` typeable. `"plaintext-only"` forbids pasted formatting. *(12, 15)*
- **context (React context)** — a way to hand a value to every component nested inside a *provider* without passing props by hand; `useContext` reads it (`LodContext`, `LibraryEmbedCtx`). *(05, 11)*
- **context menu / flyout** — the right-click menu (a data-driven component; any code can open it with a list of items) / a sub-menu that opens beside a parent item. *(06)*
- **controlled pattern** — React Flow never owns the node/edge arrays; our store does. React Flow sends `NodeChange`/`EdgeChange` messages and we apply them with `applyNodeChanges`. *(05)*
- **consent screen** — the dialog an INSTALLED plugin must pass once per version before any of its code runs: name, author, the exact declared contributions, and the plain warning that it is arbitrary code with full disk access. Decline keeps it listed but inert. *(17; handbook installing-plugins.md)*
- **controller** — `src/state/controller.ts`: a module of plain async functions (`enterProject`, `switchToCanvas`, `ingestFiles` …) that coordinate stores and storage. Components call it; they never touch storage. *(04)*
- **`convertFileSrc`** — the JavaScript helper that turns a disk path into an asset-protocol URL. Wrapped as `toMediaSrc` in `platform.ts`. *(03)*
- **core / host process** — the Rust program (`main.rs`) that creates the window ("the Rust side"). *(03)*
- **correlation id** — the ids (`commandId`, `nodeId`, `runId`…) stamped on events and Terminal lines so you can trace one action end to end; carried in `EventCtx`. *(09, 17)*
- **CORS** — browser rules about which web origins may call which servers; a refusal shows up as a network error from `fetch`. *(09)*
- **crate** — a Rust package (the Rust word for "library"). *(02)*
- **credits** — the currency Google Flow charges per generation. The placeholder costs zero. *(09)*
- **CSP (Content Security Policy)** — a rule set that limits where a page may load scripts/images from. `csp: null` in `tauri.conf.json` means "no rules". *(03)*
- **CSS variable / custom property / token** — a named value like `--accent: #e8762c;` defined once on `:root` and reused with `var(--accent)`. *(15)*
- **curate / pick** — clicking the ✓ on a result sets `data.picked = true`; picked cards keep full slots, the rest become dimmed and pile up. *(10)*

## D

- **data type (registry)** — what flows through a port: `image`, `video`, `media` (a union: `accepts: ["image", "video"]`), `annotation` (a text note). A `DataTypeManifest` in the kernel registry (`src/kernel/registry/dataTypes.ts`); `compatible(portType, sourceType)` is the one type check. *(05, 17)*
- **dead code** — code that exists in the repo but nothing imports or calls it. The chapters named the dead files they found (after grepping for callers); Phase 0 deleted them, so what is left is a few dead store *actions*. *(07, 08, 12, 13, 14, 17)*
- **debounce** — wait until the trigger has been quiet for N ms, then act once (autosave 500 ms, manifest writes 1.5 s, line edits 350 ms). *(04, 11, 12)*
- **debug build / release build** — fast-to-compile with checks / optimized for speed and size. cargo puts them in `target/debug/` and `target/release/`. *(02)*
- **dependency / devDependency** — a library the app needs at run time / only while building or testing (in `package.json`). *(02)*
- **dependency map / graph; leaf / hub** — a drawing of which folder imports which; a *leaf* imports nothing from other tab folders, a *hub* is imported by many. *(14)*
- **desktop shell** — the small native program (Rust, `src-tauri/`) that opens a window and puts the web page inside it. *(01, 03)*
- **detail (terminal)** — an optional long payload (JSON body, stack trace) attached to a terminal line, hidden behind a toggle. *(09)*
- **dev server** — Vite's local web server at `http://localhost:5173` that serves the app while you edit it. *(02)*
- **`devicePixelRatio` (DPR) / physical vs CSS pixels** — on a 150 % Windows display one CSS pixel is 1.5 physical pixels. Tauri reports drop positions in physical pixels; the code divides by DPR. *(03, 08)*
- **`dispatch(name, params, { source })`** — the one door into the app: sends a command through the bus and resolves to a `CommandResult` (`ok: true` with an optional value, or `ok: false` with a `KernelError`). It never throws. *(17)*
- **dispatch (shortcuts)** — walk the list of matchers and run the action of the first that says yes. *(15)*
- **`display: none`** — a CSS rule that hides an element but keeps it mounted; this is how the canvas is hidden on other tabs. *(14)*
- **djb-style hash** — a tiny fast string hash (multiply by 33, add char code); not cryptographic. *(11)*
- **`.docx`** — a Word file; really a ZIP archive of XML; the text is in `word/document.xml`. *(12)*
- **DOM** — the live tree of HTML elements in a page. *(09)*
- **Docs Hub** — the `docs-hub` core plugin (Phase 8): ONE tab where the kernel handbook and every enabled plugin docs page live, with one search over all of it; markdown renders from marked TOKENS to React — never innerHTML. *(17)*
- **double-snapshot guard** — a dev-only warning when a command registered `undo: "boundary"` (the bus snapshots for it) also snapshots inside its handler; keyed on the *active command* so background snapshots (settle-time rearrange) never trip it. *(17)*
- **`DroppedFile`** — `{ path, name, ephemeral }`: the app's object for "a file that just arrived". *(03, 07)*
- **dynamic `import()`** — load a module later, on demand (returns a Promise). Used to break import cycles and to load rarely used code. *(04, 14)*

## E

- **edge** — one line between two nodes: `{ id, source, target, sourceHandle?, targetHandle?, type, data }`. Every edge here carries `FlowEdgeData` with `kind` (`ref` / `result` / `link` / `note`), `slot`, `deletable`, `tone`, `countLabel`. *(01, 05, 10)*
- **`EdgeLabelRenderer`** — React Flow's portal that lets an edge draw normal HTML (the ✕ button, the × N badge) on top of the SVG line. *(05)*
- **Electron** — another desktop framework that ships a full Chromium + Node.js inside every app; Tauri instead reuses the webview already on the machine. *(03)*
- **embed / host** — the Library screen mounted inside another screen (the canvas panel or the Documents tab); `LibraryEmbed.mode` is `"canvas"` or `"docs"`; `ToolsRail`'s `host` prop says which tab it sits in. *(11, 14)*
- **emit** — a compiler *writing output files*. `tsc --noEmit` = check only, write nothing. *(02)*
- **engine** — the two functions in `gen/engine.ts` (`generateImage`, `generateVideo`) that every caller uses to turn a prompt into pixels. *(09)*
- **enqueue / pump** — put a job in the line / start as many waiting jobs as the limit allows (called again whenever a job finishes). *(08, 09)*
- **envelope** — a fixed outer shape around every response; FlowPilot's is `{ success, error }`. *(09)*
- **envelope (event)** — the plain-data record one event travels as: `{ id: "evt_…", name, ts, ctx?, payload }`. *(17)*
- **environment variable** — a named value set in the OS (e.g. `OPENROUTER_API_KEY`). The page cannot read it; Rust can (`env_var` command). *(03, 12)*
- **ephemeral** — "lives only this session". Browser-mode drops give `blob:` URLs, not paths; such assets get `ephemeral: true` and a "session" badge. *(03, 07, 08)*
- **ES module (ESM)** — JavaScript files that use `import`/`export`; `"type": "module"` in `package.json`. *(02)*
- **event (Tauri event)** — a message from Rust to the page ("files were dropped here"); the page `listen`s for it. *(03)*
- **event hub** — the kernel module (`src/kernel/events/hub.ts`) everything announces changes through: `emit` (delivered in a microtask), `on` (exact / `ns.*` / `*` patterns), `emitThrottled` (bursts keep the last value). *(17)*
- **extras (left/right)** — the extra spoken words of a line (`leftExtras`, `rightExtras`), kept separate from `line.text`. *(12)*

## F

- **facet** — a filter dimension (tags, categories); `collectFacets` lists every one in use. *(11)*
- **`fake-indexeddb`** — an npm package providing an in-memory IndexedDB so storage code can run in Node tests. *(02, 15)*
- **`fflate`** — a tiny ZIP library; `unzipSync` opens a `.docx` in memory. *(12)*
- **FIFO** — first in, first out: within one lane the job that arrived first runs first. *(09)*
- **file handle / resource id (rid)** — when the page calls `open(path)`, Rust opens the file and returns a small number that stands for it; later `read`/`seek`/`close` pass that number. *(03)*
- **File System Access API** — the browser API (`window.showDirectoryPicker`) that lets a plain web page read a folder the user picks (Chromium only, session-only). *(11)*
- **file watcher** — the dev server's disk watcher (chokidar). `src-tauri/` is deliberately excluded. *(02)*
- **fire-and-forget** — starting an async job without waiting: `void saveItems(...)`. *(11)*
- **`fitView`** — React Flow's "move the camera so these nodes fill the screen". *(05)*
- **flex sibling / flexbox** — CSS layout that lines boxes up in a row; the terminal panel is a flex sibling of the canvas, so opening it makes the canvas narrower. *(09)*
- **flow coordinates vs screen coordinates** — a node's `position` is in canvas (world) units that never change when you pan/zoom; a mouse event is in screen pixels; `rf.screenToFlowPosition(p)` converts. *(05, 07)*
- **FlowPilot** — according to the code comments, a separate program (Python FastAPI + Playwright) at `http://127.0.0.1:8001` that drives Google Flow in a real logged-in Chrome. **Not in this repository.** *(09)*
- **frame clone** — a per-generator copy of an image node made only to serve as a start/end frame (`data.frameClone = true`). *(06, 10, 13)*
- **frame slot / first frame / last frame** — a video generator in Frames mode has two fixed reference slots (one image each); edges into them carry `slot: "first" | "last"`. *(10)*
- **frontend** — the part that draws the screen and reacts to clicks: everything in `src/` (TypeScript + React), running in the webview. *(01)*

## G

- **generator** — an `imageGen` or `videoGen` node: the card with the prompt box and the Run button. *(07, 10)*
- **`getState()` / `setState()`** — read or write a zustand store from outside React: `useApp.getState().toast("hi")`. *(04)*
- **`getRf()` / `rfInstance.ts`** — a module-level handle to the React Flow instance so non-component code can call `screenToFlowPosition`, `setCenter`, `fitView`. *(05, 06, 07)*
- **ghost element** — a throwaway `<div>` that follows the pointer during a dock drag. *(06)*
- **glob** — a path pattern with wildcards; `**` means any path, any depth (capability file, asset scope). *(03)*
- **Google Flow** — Google's web app that generates images (Nano Banana) and videos (Veo). The app never calls it directly; FlowPilot does. *(09)*
- **gradient / hue** — a smooth colour fade / a position on the colour wheel (0–360°). The placeholder picks a hue from the prompt's hash. *(09)*
- **GSAP / tween** — the GreenSock animation library; a *tween* moves a value smoothly from A to B over a duration (`gsap.to`, `gsap.fromTo`, `.kill()`). Used by Rearrange, the camera glide and panel slides. *(10, 15)*

## H

- **handle** — the small dot on a node where an edge starts (source) or ends (target). Ids used here: `"out"`, `"in"`, `"ref"`, `"frameFirst"`, `"frameLast"`, `"note"`, `"note-out"`. *(04, 05)*
- **heartbeat (worker)** — the `{type:"heartbeat"}` line an OS worker prints every 500 ms so the supervisor knows it is alive; 3 missed beats flag the worker (and its runs) `unresponsive`, a flag that clears when beats resume. *(03, 17; handbook workers.md)*
- **hash / SHA-256 / fingerprint** — a hash turns any bytes into a fixed-length digest; same input ⇒ same digest. The Library hashes the first 128 KB + last 128 KB + size of a file with `crypto.subtle.digest("SHA-256", …)`. *(03, 11)*
- **headless** — running with no window and no DOM (tests in Node). Detected with `typeof window === "undefined"`. *(09)*
- **HMR (hot module replacement)** — the dev server pushes only the changed piece into the running page without a full reload; React Fast Refresh keeps component state. *(02)*
- **HTML5 drag-and-drop** — the browser's `draggable`/`dragstart`/`drop` events. Deliberately NOT used for internal drags because Tauri's OS-drop handler swallows them on Windows. *(03, 06)*
- **HTTP / `fetch` / status code / payload / REST endpoint** — the request/response protocol; `fetch()` sends a request; `2xx` means success (`res.ok`); the payload is the data inside; an endpoint is an address that does one thing (`POST /api/generate-and-return`). *(09)*
- **HTTP Range request** — "give me only bytes 1000–2000"; `<video>` uses it to seek; the server answers `206 Partial Content`. *(03)*
- **hydrate** — fill a placeholder with real data that arrives later (duration, size, poster). Not a user action, so not undoable. *(04, 07, 08)*

## I

- **`idb`** — a small library that wraps IndexedDB's callback API in Promises (`openDB`, `get`, `put`, `getAll`, `delete`). *(04)*
- **idempotent** — doing it twice gives the same result as once (Rearrange; `init` guards). *(10, 11)*
- **identifier (app id)** — the reverse-domain id `com.tavio.brollcanvas`; names the app's data folder. *(02)*
- **identity (of an image)** — `blobKey ?? posterKey ?? path`: the one string that says "this is the same picture". *(13)*
- **import / import cycle** — one file loading another; a cycle (A imports B, B imports A) causes "undefined at load time" bugs, so the code avoids it with pub/sub and dynamic `import()`. *(04, 14)*
- **index string** — a line label: `H2-L3` = third line of the second hook; `P1-L2` = second line of the first paragraph. *(12)*
- **IndexedDB** — the browser's built-in database, inside the webview's profile folder, surviving restarts; stores JavaScript objects and bytes under keys, grouped in *object stores* ("tables"); every call is asynchronous. This app opens six databases: `broll-canvas`, `broll-projects`, `broll-library`, `broll-docs`, `broll-prompts`, `broll-gallery`. *(01, 04, 14)*
- **ingest queue (`IngestQueue`)** — the bounded (2 at a time) worker pool that runs thumbnail probes. *(08)*
- **ingredient** — a reference that goes into a generator's single blue input; many allowed; ingredients pile up. *(10)*
- **installed plugin** — a plugin loaded from a folder under the app data directory (`plugins/<id>/`) instead of being compiled into the app: `plugin.json` + ONE self-contained bundle + docs, enabled only behind the consent screen (Phase 8). *(17)*
- **interface (TypeScript)** — a description of the *shape* of an object (which properties/methods). Disappears at run time. *(04)*
- **`invoke`** — the JavaScript function (`@tauri-apps/api/core`) that asks the Rust side to run a command and returns a Promise. *(03)*
- **IPC (inter-process communication)** — messages between two processes; here between the web page and the Rust shell (`invoke`, events, plugin calls). *(01, 03)*
- **`isTauri` / `__TAURI_INTERNALS__`** — `"__TAURI_INTERNALS__" in window`: true inside the desktop app, false in a plain browser. *(02, 03, 13)*

## J

- **job / `JobPhase` / lane** — one unit of generation work ("make one image"); its phase is `queued → generating → ready | failed`; a lane is a priority line (`high`, `normal`, `low`). *(09)*
- **JSON** — text that encodes objects (`{"success": true}`). *(09)*
- **JSX / TSX** — the `<Tag>` syntax inside JS/TS files; sugar for function calls, must be transpiled. *(01, 02)*

## K

- **keep set** — the cards in a batch that keep a full slot after Rearrange: picked, liked, still generating, or consumed (feeding another generator). Everything else may pile. *(10)*
- **key event / `KeyboardEvent` / `metaKey`** — the object the browser hands you when a key goes down/up (`.key`, `.ctrlKey`, `.metaKey` = Command/Windows key, `.shiftKey`, `.repeat`, `.target`). *(15)*

## L

- **level (terminal)** — `debug` / `info` / `warn` / `error`. *(09)*
- **like (♥)** — `data.liked = true` on a media card; liked cards never pile up. *(10)*
- **line prompt / spoken text / master prompt** — spoken text = left extras + line + right extras; master prompt = reusable character/style text; line prompt = `"<master prompt> She says: \"<spoken text>\""`. *(12)*
- **listener (event listener)** — a function handed to the browser with `addEventListener`; called every time the event happens. *(15)*
- **location / `relPath`** — one place an item's bytes live: `{ rootId, relPath }`; `relPath` is relative to the root with forward slashes. *(11)*
- **`localStorage`** — a tiny synchronous key→string store in the browser, surviving restarts. This app's keys all start with `bcv:` — five fixed keys (`bcv:engine-mode`, `bcv:galleryMigrated`, `bcv:keys`, `bcv:inspectorW`, `bcv:terminal-open`) plus two key families (`bcv:linesnav:<projectId>`, `bcv:tiles:<surface>`). *(01, 04)*
- **lock file** — `package-lock.json`: the exact version of every installed package. *(02)*
- **LOD (level of detail)** — when zoomed out below a threshold, cards stop drawing images and become flat rectangles in their `avgColor`; one boolean from `LodContext`. *(05, 08)*
- **`lucide-react`** — the icon library; each icon is a React component rendering an inline SVG. *(06, 15)*

## M

- **macro (Rust)** — code that writes code at compile time; names end in `!` (`generate_handler!`, `generate_context!`). *(02, 03)*
- **manifest / sidecar** — the `.broll-library.json` file written into each Library root; "sidecar" = metadata riding beside the media. *(11)*
- **MCP (Model Context Protocol)** — the standard an AI tool (Claude Code, others) uses to discover and call another program's capabilities ("tools"). The app speaks it on `POST /mcp`; Rust owns the envelope, the webview owns the 14 tools. *(17; handbook agent-gateway.md)*
- **manifest (node type)** — a plain JSON description of one node type (`NodeTypeManifestSchema`): its ports, `defaults`, `agent` text and `ui` (component *name*, minimap colour). Code the manifest needs — a connection predicate, a per-port type resolver — is referenced by id and registered beside it. The six core ones live in `src/canvas/nodeManifests.ts`. *(05, 17)*
- **matcher** — a tiny function that looks at a key event and answers "is this my key?" *(15)*
- **measured size** — React Flow measures each node's real pixel size after render (`node.measured.width/height`); helpers `w()`/`h()` prefer it. *(10)*
- **`MediaRecorder`** — a browser API that records a media stream (e.g. a painted `<canvas>` + audio) into a `.webm` blob in real time. Used by the placeholder video painter and the Library exporter. *(03, 09, 11)*
- **`memo` (`React.memo`)** — wraps a component so React skips re-rendering it when its props did not change. All node components are wrapped. *(05, 08)*
- **media plane** — the kernel's rules and code for showing media without moving bytes: handles, the URL cache, the probe cache, video slots, `MediaService` (`src/kernel/media/`, Phase 5); handbook `media-plane.md`. *(08, 17)*
- **MediaService** — the one door to media for plugins and agents: `url(h)`, `posterUrl(h)`, `meta(h)`, `stats()` by handle (`src/kernel/media/mediaService.ts`); its stats are `system.snapshot.media` and the Processes Media card. *(08, 17)*
- **merge (library)** — combine a fresh scan with known items without losing metadata. *(11)*
- **microtask / `queueMicrotask`** — a tiny job that runs right after the current function finishes, before the browser paints. *(04, 05)*
- **migration** — code that converts an old saved shape into the current one on load (`storage/migrations.ts`). *(04)*
- **MIME type** — a short label for a file's kind (`video/mp4`, `image/png`). *(03, 09)*
- **missing / offline (library item)** — an item whose file is gone from every known location; metadata kept, hidden unless "Show offline". *(11)*
- **mock / stub** — a fake stand-in for something real in a test (`vi.fn()`, a fake `fetch`). *(09, 15)*
- **modal / overlay** — a full-window layer drawn on top of everything that you must close. *(06, 13)*
- **module / module variable / singleton** — one `.ts` file is a module; a top-level variable in it exists once for the whole app (`mode` in `engine.ts`, `lanes` in `jobQueue.ts`). React does not watch it. *(04, 09)*
- **mount / unmount** — React puts a component on the page / removes it (local state is thrown away; store data is not). A file nothing imports is never mounted. *(06, 09, 14)*
- **MSI** — a Windows installer file; Tauri builds it with WiX. *(02)*
- **MSVC build tools** — Microsoft's C/C++ compiler and linker, needed by Rust's default Windows toolchain. *(02)*
- **mutation / `mutate`** — any store function that changes data. `canvasStore.mutate(fn)` is the generic "change nodes and edges" function; it snapshots by default, `{ snapshot: false }` skips that. `updateNodeData` patches one node without a snapshot. *(04, 07, 10)*

## N

- **narrate** — write a human-readable line into the Terminal (`log(tag, text)` or `term.info(...)`). *(09)*
- **`NodeChange` / `EdgeChange` / `applyNodeChanges`** — React Flow's small "something changed" messages and the helper that applies them to our arrays. *(05)*
- **NDJSON** — "newline-delimited JSON": one complete JSON object per line, the worker wire format (each line is a hello/heartbeat/task/result/log message; `src/kernel/protocol/worker.ts` is the authority). *(17; handbook workers.md)*
- **node-type registry** — the kernel module (`src/kernel/registry/nodeTypes.ts`) that holds the node-type manifests and answers for them: `connectionVerdict`, `capacityConflicts`, `minimapColorFor`, `defaultsFor`, `describeNodeTypes`. DOM-free, store-free; `FlowCanvas` builds React Flow's `nodeTypes` table from it. *(05, 17)*
- **`nodes.describe` / teaching card** — the agent-visible command that returns the manifests' agent text, port tables (kernel-owned ports omitted), the data types and the connection rules in words; `query` filters by substring. *(17)*
- **`node_modules/`** — the folder npm fills with packages; never edited, never committed. *(02)*
- **non-destructive edit** — trim In/Out and speed saved as numbers (`ClipEdit`) next to the item; the file is never changed. *(11)*
- **npm** — Node's package manager; downloads packages and runs the `"scripts"` in `package.json`. *(02)*

## O

- **object store** — a "table" inside an IndexedDB database (`broll-canvas` has `canvases`, `meta`, `posters`). *(04)*
- **object URL / blob URL** — a temporary `blob:…` address made with `URL.createObjectURL(blob)` so `<img>`/`<video>` can show in-memory bytes; dies on reload; leaks memory if you keep making new ones, which is why `posterUrls.ts` caches them. *(01, 08)*
- **offscreen element** — an `<img>`, `<video>` or `<canvas>` created with `document.createElement` but never put on the page; it still loads and decodes. *(03, 08)*
- **`onlyRenderVisibleElements`** — a React Flow option to skip off-screen nodes. The README mentions it; chapter 05 §8 says whether the code actually passes it. *(05)*
- **OpenRouter** — a web service that forwards chat requests to many AI models; the Documents tab asks `openai/gpt-4o-mini` to split a script. *(12)*
- **origin** — scheme + host + port of a web address; browsers treat different origins as strangers. *(09)*

## P

- **`panOnDrag`** — which mouse buttons move the camera when dragged on empty space. *(05)*
- **path vs URL** — a path (`C:\clips\a.mp4`) says where a file is on disk and cannot be loaded by a web page; a URL (`https://`, `blob:`, `http://asset.localhost/…`) can. *(08)*
- **`pendingFocus`** — a note in `appStore` ("when you land on a canvas, find the node stamped X and glide to it") used by LinesNav. *(06, 12)*
- **persist / write-through** — save so data survives closing the app / save immediately after every change. *(01, 12)*
- **Phase 0** — the first step of the platform conversion (2026-08-28): the tree went under git, the unmounted leftovers this guide had flagged were deleted (13 components, `imageGenFeature.ts`, `galleryMedia.ts`), the frame-assignment helpers moved to `src/canvas/frameAssign.ts`, `npm run check` (`tsc --noEmit && vitest run`) became the gate, and the old host-app merge wording was removed. Its Migration log and decision log are chapter 17. *(17)*
- **pile / stack** — several cards cascaded on top of each other (14 px offsets) taking one slot; `data.stacked = true`; the top card shows the count, one visible edge carries `countLabel`. *(05, 10)*
- **placeholder** — (1) an asset card shown instantly with a spinner while the file is read (`status: "processing"`); (2) the placeholder *transport*: the zero-credit local painter in `gen/placeholder.ts`. *(07, 09)*
- **plugin (Tauri plugin)** — a ready-made bundle of commands added with `.plugin(...)` plus a matching npm package: `dialog` (pickers) and `fs` (file system). *(02, 03)*
- **pointer events / pointer capture** — `pointerdown/move/up`, the unified mouse/touch/pen events; `setPointerCapture` keeps sending moves to one element until release. *(06, 11)*
- **polling** — asking "are you done yet?" repeatedly with a short sleep, until done or timeout. *(09)*
- **port** — a number a server listens on; Vite uses `5173` (strict, so Tauri can find it). *(02)*
- **port (node)** — one handle on a card, as the manifest declares it: `id`, `direction` (`in` = target, `out` = source), `dataType`, `capacity`, `label`, and optionally `system` (kernel-owned: only result edges — a generator's `out`, a result card's `in`), `predicate` (a rule by id), `resolveType` (read the real type from node data, e.g. an asset's `kind`). *(05, 17)*
- **pool (media / Studio)** — the kernel selector `readyVideoPool`: every READY video of the OPEN canvas as `{ nodeId, nodeType, name, handle, meta }`; plugins read it as `ctx.media.pool()`, and `studio.poolChanged` announces changes (ids only, throttled). *(08, 17)*
- **poster / poster key** — the thumbnail image of a clip or image (JPEG, ≤ 340 px long edge) stored in the blob store under a key like `poster:<nodeId>`; `usePosterUrl(key)` turns it into an `<img src>`. *(03, 04, 08)*
- **predicate (connection)** — a small function a port names by id (`predicate: "videoRefsAllowed"`) and the registry calls with the two nodes and the source's resolved data type; JSON cannot hold a function, so the manifest names it. Today's one: a video may enter `videoGen.ref` only on Omni Flash + Ingredients. *(05, 17)*
- **`preventDefault()` / `stopImmediatePropagation()`** — "do not do your built-in thing for this key" / "no other listener may see this event". *(15)*
- **`prefers-reduced-motion`** — an OS accessibility setting ("animate less"); every GSAP call checks it and skips animation if set. *(10, 15)*
- **poster:h:<hash>** — a content-keyed poster: one poster record per dropped file, shared by every node that shows it (Phase 5); the older `poster:<nodeId>` keys stay valid. *(08)*
- **primitive selector** — a selector that returns a string/number instead of a fresh array/object (often a joined string), so zustand's `Object.is` comparison can say "nothing changed". *(06, 13)*
- **probe** — open a media file off-screen to read duration, width, height and make a poster (`probeAndPoster` in `media/probe.ts`). In the webview — no ffmpeg. *(04, 08)*
- **probe cache** — `path|size|mtime` → `{meta, posterKey}` in the `broll-kernel` database; a re-dropped file hydrates from it without a decoder (`src/kernel/media/probeCache.ts`, Phase 5). *(08, 17)*
- **process** — one running program as the OS sees it; processes cannot read each other's memory, only send messages. *(03)*
- **project / project-scoped vs global / `ProjectGate`** — the outer folder every canvas and document lives in (only one open at a time, `useProjects.activeId`); canvases and documents carry a `projectId`, the library and prompts are global; `ProjectGate` is the first screen. *(04, 14)*
- **prop** — an input passed to a component like an HTML attribute (`<ToolsRail host="canvas" />`). *(04)*
- **protocol / URL scheme** — the part before `://`; Tauri registers the custom `asset` scheme. *(03)*
- **pub/sub (publish/subscribe)** — one place keeps a list of callbacks; others add themselves; when something happens everyone on the list is called. Used once: `onEdgeCreated`. *(04, 14)*
- **pure function** — output depends only on inputs; touches no store, screen or disk; easy to test (`autoLayout.ts`, `docsCore.ts`, `libraryCore.ts`). *(10, 12)*

## Q

- **queue / worker pool** — a waiting line where only N jobs run at once. Two here: `IngestQueue` (probes) and `jobQueue` (generation, with priority lanes). *(01, 08, 09)*

## R

- **React** — the UI library: components are functions that return screen; when the data they read changes, React re-runs them (*re-render*) and updates only the changed parts of the page. *(01, 04)*
- **React Flow (`@xyflow/react` v12)** — the library that draws the infinite pannable/zoomable surface with draggable nodes and edges; we give it arrays + callbacks and register our own node/edge components. *(01, 05)*
- **React root** — `<div id="root">` in `index.html`, where React draws the whole app. *(02)*
- **`ReactFlowProvider` / `ReactFlowInstance`** — the wrapper that creates React Flow's internal store (so hooks work outside `<ReactFlow>`) / the object with camera methods (`fitView`, `setViewport`, `screenToFlowPosition`). *(05)*
- **reconcile** — compare what exists with what should exist; add the missing, update the changed, remove the gone (`canvasBuilder.ts`). *(12)*
- **reference (ref)** — an image or video wired *into* a generator as input via a `ref` edge; either an ingredient or a frame slot. *(07, 10)*
- **regex** — a text-matching pattern like `/^\s*hook\s*(\d+)?/i`. *(12)*
- **recipe** — a saved sequence of commands (`{name, params}` steps) replayed by `recipes.apply`; `{{param}}` placeholders fill from the caller, `{{$N.field}}` reads step N's result. Stored in `broll-kernel` v4; the built-in `recipe.imageBatch` is code-backed. *(17; handbook agent-gateway.md)*
- **registry (node types / data types)** — see *node-type registry* and *data type (registry)*: the kernel's tables of manifests, and the functions that answer from them. *(05, 17)*
- **remount** — React throws an element away and builds it fresh; changing a component's `key` forces it. *(12)*
- **`requestAnimationFrame` (rAF)** — "call me right before the next screen paint" (~60×/s). *(05, 09, 11)*
- **`requestVideoFrameCallback`** — fires when a video frame has actually been presented, with its `mediaTime`. *(11)*
- **`ResizeObserver`** — calls you back whenever an element's size changes. *(11)*
- **result / result card** — a `genImage` or `genVideo` node: one output card of a Run (`RESULT_KINDS`). *(07, 10)*
- **`rev`** — a revision counter in `canvasStore` that goes up on every change worth saving; the autosave compares it with `lastSavedRev`. *(04, 06, 07)*
- **root (library)** — a folder the user pointed the Library at (a "directory" in the UI), or a virtual canvas root; type `LibraryRoot`. *(11)*
- **run (kernel)** — one unit of slow work the kernel tracks (a generation, an ingest probe) with a guaranteed lifecycle `queued → running → done | failed | cancelled | interrupted`; lives in `src/kernel/runs/runRegistry.ts`; "stalled" is a derived flag, not a status. *(17)*
- **Rust / rustup** — the compiled language of the shell / the installer-updater for the Rust toolchain (`rustc` + `cargo`). *(01, 02)*

## S

- **scan** — walk a root folder recursively, list every media file, fingerprint each one, merge into the items map. *(11)*
- **schema / `SCHEMA_VERSION`** — the exact shape of saved data and its version number (currently 5 for canvases — 3 after Phase 1's `"cancelled"`, 4 after Phase 2's edge-slot rewrite, 5 after Phase 12 declared the provenance fields `runId`/video `aspect`+`mode`; `schema: "broll-library"` / `"broll-document"` for exported JSON). *(01, 04)*
- **scope (Tauri)** — an allow-list of paths checked by the asset protocol and the fs plugin. *(03)*
- **seam** — a deliberately thin place where one implementation can be swapped for another: the storage seam (`StorageAdapter`), the engine seam (`engine.ts`), the platform seam (`platform.ts`). *(03, 04, 09)*
- **search grammar** — the Library search box's mini-language: plain words = text, `@word` = category, `#word` = tag. *(11)*
- **seed** — a number that makes a random-looking result repeatable. *(09)*
- **selection box / `SelectionMode.Partial`** — the rectangle you drag to select many nodes / "partly inside is enough". *(05)*
- **selector** — the small function you pass to a store hook (`useApp((s) => s.view)`) that picks one piece; the component re-renders only when that piece changes (compared with `Object.is`). *(04, 05)*
- **semver range** — `^2.11.1` = any 2.x.y ≥ 2.11.1; `~5.9.3` = any 5.9.x ≥ 5.9.3; no symbol = exactly. *(02)*
- **sequence (Studio)** — a named, ordered list of clips saved in `broll-studio`; each clip SNAPSHOTS its MediaHandle + name/poster/duration, so it outlives the canvas card; played fullscreen as ONE cancellable run. *(17)*
- **`seq`** — a creation counter stamped into each result's data so ordering never depends on array position (piles reorder the array). *(10)*
- **snapshot (undo)** — a deep copy (`structuredClone`) of `{nodes, edges}` pushed onto `past` *before* a user action so Ctrl+Z can restore it; `HISTORY_LIMIT` = 50. *(04)*
- **`snapToGrid`** — while dragging, positions round to a 16 × 16 grid. *(05)*
- **stack (trace)** — the list of function calls that led to an error. *(09)*
- **stamp** — a small id written into a node's `data` so another part of the app can find it later: `lineId`, `markId`, `frameClone`, `libraryItemId`. *(06, 07, 12, 14)*
- **state** — data that changes while the program runs; when it changes, React redraws. Local state lives in one component (`useState`); shared state lives in a store. *(01, 04)*
- **store (zustand)** — one JavaScript object holding a group of related data plus the functions that change it; components subscribe to a slice. Eight here: `useApp`, `canvasStore`, `useProjects`, `useLibrary`, `useDocs`, `usePrompts`, `useGallery`, `useTerminal`. *(01, 04)*
- **store owner** — the folder that defines a store; a convention, not a rule — any file can import and write any store. *(14)*
- **`StorageAdapter`** — the nine-method interface in `storage.ts` that is the only door to canvas persistence and the blob store; `IdbStorage` implements it over IndexedDB. *(04, 14)*
- **stray file** — a file in the repo that nothing imports. *(02)*
- **StrictMode** — a React development-only wrapper that runs effects twice to catch bugs; the `booted` ref guards `initApp()` against it. *(02, 04)*
- **`structuredClone`** — a built-in deep copy of plain data (objects, arrays, Blobs, ArrayBuffers); throws on functions. *(04)*
- **subscribe** — "call me whenever this changes": components via the store hook, plain code via `store.subscribe(...)` (the autosave). *(04)*
- **supervisor (worker)** — the Rust module (`src-tauri/src/supervisor.rs`, Phase 11) that spawns worker processes, watches their heartbeats, restarts them after crashes (max 3, growing backoff; a manual Kill resets the count), and streams their events/metrics to the webview as `worker://event` / `worker://metrics`. *(03, 17; handbook workers.md)*
- **supply-chain attack** — when a library you install (npm/crates.io) is malicious or hacked and runs with your app's powers. *(03)*

## T

- **tab / view** — in this app just a string in `appStore.view` (`"canvas" | "library" | "prompts" | "docs" | "settings" | "processes"`; the never-used `"gallery"` member was removed in Phase 0, `"processes"` — the runs/queue/cancel tab — was added in Phase 4), not a browser tab. *(14)*
- **tainted canvas** — drawing a cross-origin image/video onto a `<canvas>` marks it tainted and `toBlob()` refuses; file-served media (`asset.localhost`) counts as cross-origin, so the clip editor re-fetches bytes into a same-origin `blob:` URL. *(11)*
- **Tauri** — the framework that wraps a web page in a native window (Rust host + webview), provides file dialogs, file access, the asset protocol and IPC. Version 2. *(01, 03)*
- **terminal** — the app's own log panel (not the OS terminal): a store of lines with a level; everything narrates into it. *(09, 14)*
- **test environment** — the pretend world a test runs in; `node` = plain Node, no DOM. *(02)*
- **test mode (`testMode`)** — a `flowConfig` flag, `true` by default, that forces the cheapest model names onto every wire request. *(09)*
- **throttle** — deliver at most once per time window; the hub's `emitThrottled` keeps the LAST value of a burst (a 3-second drag becomes ~10 `canvas.changed` per second, not 300). *(17)*
- **timeout** — a deadline after which we give up waiting. *(09)*
- **toast** — a small message at the bottom that disappears by itself after ~2.6 s (`useApp.getState().toast("…")`). *(03, 06)*
- **tombstone (plugin)** — the uninstall fallback when folder removal fails: the plugin is remembered as gone and never loads again, but its folder stays on disk until deleted by hand. *(17)*
- **transpile** — convert source from one syntax to another (TypeScript/JSX → plain JavaScript) without running it. *(02)*
- **transport** — the object that actually produces pixels: `placeholderTransport` or `flowTransport`, both implementing the `FlowTransport` interface. *(09)*
- **`TreeWalker`** — a browser helper that visits every text node inside an element in order. *(12)*
- **`tsc --noEmit` / type check** — run the TypeScript compiler only to find type errors, writing no files; the first step of `npm run build`. *(02, 06)*
- **TypeScript (TS)** — JavaScript plus type annotations; checked at build time, then erased. Browsers cannot run it directly. *(01, 02)*

## U

- **uncontrolled input** — React seeds the text once and then stops re-rendering it; the DOM owns the text (so the caret never jumps). *(12)*
- **unit test** — a small program that calls a function with known input and checks the output. *(12, 15)*
- **URL cache** — one object URL per blob-store key per session, never revoked on purpose, counted and announced (`src/kernel/media/urlCache.ts`, Phase 5; `posterUrls.ts` is the hook over it). *(08, 17)*
- **URL encoding (percent-encoding)** — `C:\a b.mp4` → `C%3A%5Ca%20b.mp4` (`encodeURIComponent`). *(03)*
- **`useEffect` / `useRef` / `useState` / `useMemo`** — React hooks: run code after drawing (with cleanup) / a box whose value survives re-renders without causing them / local state / compute a value once and keep the same object. *(04, 05)*
- **`useShallow`** — a zustand helper that compares the *contents* of a returned array/object instead of its identity, avoiding endless re-renders. *(05, 10)*

## V

- **vertical slice** — a folder that owns its UI, its store and its persistence, touching the core only through a few imports (`library/`, `docs/`, `prompts/`, `gallery/`, `projects/`). *(04, 14)*
- **video slot** — one mounted `<video>` element; every mount site reports one to the kernel registry so `activeVideoSlots` is a real count of decoders in use (`src/kernel/media/videoSlots.ts`, Phase 5). *(08, 17)*
- **viewport** — where the camera is: `{ x, y, zoom }`; saved per canvas. *(04, 05)*
- **virtualized grid / masonry** — render only the cards on screen (plus a margin), placed column by column at their own aspect ratios. *(11)*
- **Vite** — the frontend bundler and dev server (uses esbuild and Rollup inside). *(01, 02)*
- **vitest / `describe` / `it` / `expect`** — the test runner and its three main words (group / one test / assertion). *(02, 15)*

## W

- **Web Audio (`OfflineAudioContext`, `decodeAudioData`, `AudioContext`, `createMediaElementSource`, `createMediaStreamDestination`)** — the browser's audio engine; used to decode a clip's samples for the waveform and to route a `<video>`'s sound into the exporter's recording stream. *(11)*
- **WebM** — an open video format browsers can record and play. *(09)*
- **webview / WebView2** — a browser engine embedded in a native window with no address bar; on Windows it is WebView2 (Edge/Chromium, already installed), so "what can the app decode" = "what Edge can decode". *(01, 03)*
- **wire / on the wire** — what is actually sent over HTTP, as opposed to what the UI shows. *(09)*
- **worker (OS worker)** — a separate helper PROCESS the app runs (Phase 11; the first is `media-worker`, which hashes library files byte-for-byte identically to the in-page fingerprint). Crashes are isolated: the app survives, the supervisor restarts it, in-flight tasks fail `WORKER_GONE` and callers fall back to the webview path. Not to be confused with the library's metadata *sidecar* file. *(03, 11, 17; handbook workers.md)*
- **`WorkspaceIndex`** — `{ order: string[], activeId }`: the tab order and last active canvas, stored under key `"index"` in the `meta` store. *(04)*

## X

- **XML run** — in Word XML, `<w:p>` is a paragraph, `<w:r>` a run (one style), `<w:t>` the text, `<w:b/>` bold, `<w:pStyle w:val="Heading1"/>` a heading. *(12)*

## Z
- **zip-slip** — a malicious archive whose entry names use `..` or absolute paths to write OUTSIDE the target folder; the plugin installer refuses such zips before writing anything (Phase 8). *(17)*

- **`z-index`** — the CSS number that decides which overlapping element is on top. *(06, 15)*
- **zustand** — the tiny store library: `create(...)` makes a React hook that is also a store; `createStore(...)` (from `zustand/vanilla`) makes a plain store with no React attached (used for `canvasStore` so tests can create their own). *(01, 04)*
