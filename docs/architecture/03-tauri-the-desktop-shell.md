# Chapter 03 — Tauri — the desktop shell, and every place the frontend talks to it

> **Files covered:** [src-tauri/src/main.rs](../../src-tauri/src/main.rs) · [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) · [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml) · [src-tauri/build.rs](../../src-tauri/build.rs) · [src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json) · [src/platform/platform.ts](../../src/platform/platform.ts) · and the Tauri-touching parts of [src/docs/docsStore.ts](../../src/docs/docsStore.ts), [src/gallery/galleryStore.ts](../../src/gallery/galleryStore.ts), [src/library/canvasBridge.ts](../../src/library/canvasBridge.ts), [src/library/exporter.ts](../../src/library/exporter.ts), [src/library/libraryFs.ts](../../src/library/libraryFs.ts), [src/prompts/promptsStore.ts](../../src/prompts/promptsStore.ts) (two more Tauri-touching files, `gallery/galleryMedia.ts` and `panels/RightPanel.tsx`, were removed in Phase 0 — their sections below keep their headings and say so)
> **Read this after:** chapter 01 (the big picture) and chapter 02 (how the program is built and run).   **Time to read:** ~50 min

---

## 1. What this part is for (plain words)

B-Roll Canvas is, at heart, a web page: HTML, CSS and JavaScript written with React. But the user does not open it in Chrome. They double-click `B-Roll Canvas.exe` and get a normal desktop window. **Tauri is the thing that turns the web page into that desktop window.** It also gives the web page a few powers a normal web page does not have: it can open the real files on your `C:` drive, show the Windows "Open file" dialog, read folders, write files, receive files that are dragged in from Explorer, and read an environment variable. This chapter explains every single place where the web page uses one of those powers, what happens on the other side (in Rust), and what the app does instead when it runs in a plain browser.

---

## 2. Words you need to know first

- **Tauri** — a framework (a ready-made set of code) that wraps a web page in a native desktop window. The window part is written in Rust. Version 2 is used here (`tauri = "2"` in `Cargo.toml`).
- **Rust** — a compiled programming language. Tauri's "host" side is written in it. The only Rust file with app code is `src-tauri/src/main.rs` (20 lines); `src-tauri/build.rs` is a 3-line build script that also counts as Rust.
- **attribute (Rust)** — a note in `#[...]` brackets attached to a piece of code that changes how the compiler treats it (like a decorator). With a `!` (`#![...]`) it applies to the whole file/crate.
- **`Option<String>`** — Rust's way of saying "either `Some(value)` or `None`" — like `string | null` in TypeScript. Over IPC it becomes JSON `"value"` or `null`.
- **race (race condition)** — when two things finish in an unpredictable order and the code must be correct either way (example: the canvas unmounts before a subscription Promise resolves).
- **HTTP status codes 200 / 206 / 403 / 404** — the number a web server answers with: `200` OK (whole file), `206` Partial Content (a slice), `403` Forbidden (not allowed), `404` Not Found.
- **`SafePathBuf`** — a Tauri helper type that refuses paths containing `..` (parent-folder hops), so a URL cannot "climb out" of where it points.
- **`EBUSY`** — an operating-system error code meaning "this file is busy/locked by another program".
- **File System Access API** — a newer browser feature (Chromium only) that lets a web page ask the user for a folder (`showDirectoryPicker()`) and then read files in it, without real paths.
- **`crypto.subtle`** — the browser's built-in cryptography API (hashing, etc.); used here for SHA-256.
- **bearer token / `Authorization: Bearer <key>`** — the standard HTTP header that carries a secret API key to a server.
- **Cargo** — Rust's package manager and build tool (like `npm` for Rust). `Cargo.toml` is Rust's `package.json`.
- **crate** — a Rust package (like an npm package). `tauri`, `tauri-plugin-fs` and `tauri-plugin-dialog` are crates.
- **webview** — a browser engine embedded inside a native window, with no address bar or tabs. The app's React page runs inside one.
- **WebView2** — the webview that Windows provides. It is the Microsoft Edge (Chromium) engine, already installed on modern Windows. Tauri uses it on Windows. So "what can the app play/decode" = "what Edge can play/decode".
- **Electron** — a different framework that does the same job as Tauri but ships its own full copy of Chromium and Node.js inside every app. Tauri instead reuses the webview already on the machine, so the installer is much smaller.
- **process** — one running program as the operating system sees it. Two processes cannot read each other's memory; they can only send messages.
- **core / host process** — the Rust program (`main.rs`) that creates the window. I will call it "the Rust side" or "the host".
- **frontend** — the React/TypeScript code in `src/`. It runs in the webview.
- **IPC (inter-process communication)** — the way the frontend and the Rust side talk: by sending messages, not by calling each other's functions directly.
- **command (Tauri command)** — a Rust function marked `#[tauri::command]` that the frontend may call by name over IPC. Phase 7 added the four `secret_*` keychain commands; Phase 8 REMOVED `env_var`; Phase 10 added `agent_response`, `get_agent_info` and `agent_selftest` (the MCP gateway) — today the app commands are exactly those seven.
- **`invoke`** — the JavaScript function (from `@tauri-apps/api/core`) that sends "please run command X with these arguments" to the Rust side and returns a Promise with the answer.
- **plugin (Tauri plugin)** — a ready-made bundle of commands you add to the host with `.plugin(...)`. This app adds two: `dialog` (file pickers) and `fs` (file system).
- **event (Tauri event)** — a message going the other way: the Rust side tells the frontend "something happened" (for example: "files were dropped at this position"). The frontend `listen`s for events.
- **protocol / URL scheme** — the part of a URL before `://`. `https://` and `file://` are protocols. Tauri registers a custom one, `asset`, so the webview can ask the Rust side for local files.
- **asset protocol** — Tauri's way to let `<video>` / `<img>` tags load files from disk. On Windows the URL looks like `http://asset.localhost/C%3A%5Cclips%5Ca.mp4`.
- **`convertFileSrc`** — the JavaScript helper that turns a disk path (`C:\clips\a.mp4`) into an asset-protocol URL.
- **scope** — an allow-list of paths. The asset protocol and the fs plugin each check their scope before touching a file.
- **capability** — a JSON file in `src-tauri/capabilities/` that lists which permissions the webview window gets. If a permission is not listed here, the frontend's call is refused.
- **permission** — one named thing the frontend is allowed to do, like `fs:allow-read-dir` ("may list a folder").
- **ACL (access control list)** — the general name for "who may do what"; the capability file is Tauri's ACL.
- **CSP (Content Security Policy)** — a rule string a web page can carry that tells the browser which scripts/images/connections are allowed. `csp: null` means "no rule".
- **environment variable** — a named value set in the operating system (for example `OPENROUTER_API_KEY`), readable by programs when they start.
- **blob** — a chunk of bytes held in browser memory (a `Blob` object), for example the contents of a file the user dropped into a browser tab.
- **object URL / blob URL** — a temporary URL like `blob:http://localhost:5173/1a2b...` created with `URL.createObjectURL(blob)` so an `<img>` or `<video>` can show in-memory bytes. It dies when the page reloads.
- **ephemeral** — "lasts only this session". In this app a `DroppedFile` with `ephemeral: true` holds a blob URL, not a real path ([types.ts:176-181](../../src/types.ts#L176)).
- **`DroppedFile`** — the small object `{ path, name, ephemeral }` the app uses for "a file that just arrived" ([types.ts:177](../../src/types.ts#L177)).
- **dev server** — the Vite program (`npm run dev`) that serves the frontend at `http://localhost:5173` and reloads it when code changes.
- **bundle / MSI** — the installer. `msi` is the Windows installer format Tauri builds here.
- **physical pixels vs CSS pixels** — on a high-DPI screen (Windows display scaling 125 %, 150 %...), one CSS pixel is more than one real screen pixel. `window.devicePixelRatio` is the ratio. Tauri reports mouse positions in physical pixels; the web page thinks in CSS pixels.
- **HTML5 drag-and-drop** — the browser's built-in `draggable` / `dragstart` / `drop` events. Important here because Tauri's own OS-drop handler swallows them on Windows.
- **store** — in this app, a zustand store: one JavaScript object that holds a slice of app data and lets React components subscribe to it (chapter 04 explains it fully).
- **hook** — a React function whose name starts with `use...`; it lets a component read store data or run effects.
- **`useEffect`** — the React hook that runs code after a component appears on screen and can return a cleanup function.
- **seam** — a single place in the code where you can swap one implementation for another. `platform.ts` is the Tauri-vs-browser seam.
- **Promise** — a JavaScript object that stands for "a value that will arrive later". `await promise` pauses until it arrives. Every Tauri call (`invoke`, `readDir`, the dialogs) returns one.
- **MIME type** — a short label for a file's kind, like `video/mp4` or `image/png`. A browser needs it to know how to show the bytes. The asset protocol guesses it from the first bytes of the file.
- **HTTP Range request** — a web request that says "give me only bytes 1000-2000 of this file". A `<video>` uses it to seek/scrub without downloading everything; the server answers `206 Partial Content`.
- **URL encoding (percent-encoding)** — writing characters that are not allowed in a URL as `%XX` codes: `C:\a b.mp4` becomes `C%3A%5Ca%20b.mp4`. `encodeURIComponent` does it; `decodeURIComponent` undoes it.
- **glob** — a path pattern with wildcards. `**` means "any path, any depth". Used in the capability file and the asset-protocol scope.
- **file handle / resource id** — when the frontend calls `open(path)`, Rust opens the file and gives the page back a small number (the "rid") that stands for the open file. Later `read`/`seek`/`close` calls pass that number instead of a path.
- **SHA-256 / hash / fingerprint** — a hash turns any bytes into a fixed-length "digest" (64 hex characters for SHA-256); the same bytes always give the same digest. The Library hashes the first and last 128 KB + the size of a file and calls the result the file's fingerprint (its id).
- **`Uint8Array` / `ArrayBuffer`** — raw bytes in JavaScript. `ArrayBuffer` is the block of memory; `Uint8Array` is a view of it as a list of 0-255 numbers. `readFile` returns one; `writeFile` takes one.
- **`MediaRecorder`** — a browser API that records a media stream (for example, a `<canvas>` being painted) into a `.webm` file in memory. The Library's export uses it to render trimmed clips — in real time.
- **offscreen element** — an `<img>`, `<video>` or `<canvas>` created with `document.createElement` but never put on the page; used to probe or render media without showing it.
- **IndexedDB** — the browser's built-in database, inside the webview. The app keeps canvases, posters and generated media there (chapter 04). Tauri is not involved in it.
- **blob store** — the app's name for the IndexedDB store where it keeps bytes (posters, generated images/videos, prompt images) under string keys like `poster:<id>` or `promptimg:<id>` (chapters 04 and 08).
- **poster** — the thumbnail image the app makes for a clip or image so the card can show a picture without loading the whole video (chapter 08).
- **toast** — the small temporary message the app shows at the bottom of the window (`useApp.getState().toast("…")`, chapter 06).
- **React Flow / flow coordinates** — the canvas library (chapter 05). The canvas has its own coordinate system that pans and zooms; `rf.screenToFlowPosition(client)` converts a screen pixel position into a canvas position.
- **macro (Rust)** — code that writes code at compile time. Names ending in `!` (`generate_handler!`, `generate_context!`) are macros.
- **supply-chain attack** — when a library you install from npm/crates.io (not your own code) is malicious or hacked; it then runs with the same powers as your app.

---

## 3. The big picture

### 3.1 What Tauri is, in one breath

A normal web page lives inside a browser, and the browser keeps it in a sandbox (a locked room): it cannot read your disk, it cannot open native dialogs. Tauri builds a tiny Rust program that opens a native window, puts a webview (on Windows: WebView2, the Edge engine) inside it, loads our page into that webview, and stands next to it as a helper. When the page needs something from outside the sandbox, it sends the helper a message. The helper does the job (if it is allowed) and messages back.

Compared to **Electron**: Electron ships a full Chromium browser plus Node.js inside every app, so the app is large (100 MB+) and the page can call Node directly. Tauri ships almost nothing — it reuses the webview that the OS already has — so the app is small, but the page can only do what the Rust helper explicitly exposes. That is why this chapter exists: the list of "what the Rust helper exposes" is short and exact, and the frontend has to stay inside it.

### 3.2 Two processes, one message channel

```text
 ┌──────────────────────────────────────────────────────────────────────┐
 │  PROCESS 1: the Rust host  (src-tauri/src/main.rs, compiled to .exe) │
 │                                                                      │
 │   tauri::Builder                                                     │
 │     ├─ creates the window  (title/size from tauri.conf.json)         │
 │     ├─ .plugin(tauri_plugin_dialog)   → "plugin:dialog|open/save"    │
 │     ├─ .plugin(tauri_plugin_fs)       → "plugin:fs|read_dir/stat/…"  │
 │     ├─ .invoke_handler([env_var])     → our one command "env_var"    │
 │     ├─ asset protocol handler         → serves files as HTTP         │
 │     └─ OS drag-drop handler           → emits "tauri://drag-drop"    │
 │                                                                      │
 │   gate in front of everything: capabilities/default.json (the ACL)   │
 └───────────────▲───────────────────────────────────┬──────────────────┘
                 │ IPC: invoke(cmd, args) ──────────►│
                 │ ◄────────── Promise result / event│
                 │ HTTP: GET http://asset.localhost/…│
 ┌───────────────┴───────────────────────────────────▼──────────────────┐
 │  PROCESS 2: the webview (WebView2 = Edge engine) running our page    │
 │                                                                      │
 │   React app (src/…)                                                  │
 │     ├─ platform.ts  ← the official seam (isTauri, toMediaSrc,        │
 │     │                 pickMediaFiles, listenForOsFileDrops)          │
 │     ├─ libraryFs.ts / exporter.ts / canvasBridge.ts   (plugin-fs)    │
 │     ├─ galleryStore.ts / promptsStore.ts               (fs + dialog) │
 │     └─ docsStore.ts   (invoke "env_var")                             │
 │                                                                      │
 │   window.__TAURI_INTERNALS__  ← injected by Tauri; absent in Chrome  │
 └──────────────────────────────────────────────────────────────────────┘
```

Walk through it top to bottom:

1. The Rust host starts first. It reads `tauri.conf.json`, opens a window of 1500 × 940, installs two plugins and one command, and starts the webview.
2. In dev mode the webview loads `http://localhost:5173` (Vite). In a built app it loads the files from `dist/` that were compiled into the exe.
3. Before our page's first line of JavaScript runs, Tauri injects a script that creates `window.__TAURI_INTERNALS__`. That object holds the real `invoke` and `convertFileSrc` functions. (You can see the npm package simply forwarding to it: [core.js:202](../../node_modules/@tauri-apps/api/core.js#L202) and [core.js:235](../../node_modules/@tauri-apps/api/core.js#L235).) When the page is opened in plain Chrome, this object does not exist — that is how `isTauri` is detected ([platform.ts:18-19](../../src/platform/platform.ts#L18)).
4. Every "power" call from the frontend is one of three shapes:
   - **invoke** (request → reply): `invoke("env_var", {name})`, or a plugin call like `readDir(path)` which is really `invoke("plugin:fs|read_dir", ...)` under the hood ([plugin-fs index.js:418](../../node_modules/@tauri-apps/plugin-fs/dist-js/index.js#L418)).
   - **event** (host → page, unprompted): the drag-drop events `tauri://drag-drop` etc. ([event.js:29-32](../../node_modules/@tauri-apps/api/event.js#L29)).
   - **protocol** (page asks for a URL, host answers like a web server): `<video src="http://asset.localhost/…">`.
5. The Rust side checks the ACL (capabilities) for every invoke and the asset scope for every protocol request, then does the work with the operating system.

**The one sentence to remember: the React app never touches the disk itself; it always sends a message to the Rust host, and the Rust host only honours messages that `capabilities/default.json` allows.**

### 3.3 The analogy

Think of a **hotel**. The Rust host is the building and its front desk. Our React app is a guest in a room (the webview). The guest cannot walk into the kitchen or the storage room (the file system). Instead the guest picks up the phone (`invoke`) and asks the front desk: "please list what is in folder X" or "please show the guest a form to choose a file". The front desk first checks the guest's key card (`capabilities/default.json`) — if the card does not allow that request, the desk says no. Room service delivering a meal through the hatch is the **asset protocol**: the guest asks for "the dish at this address" and the kitchen slides it through in slices (HTTP range requests — needed for video seeking). When someone drops a parcel at the hotel entrance (an OS file drop), the front desk rings the room (a Tauri **event**) and says "a parcel for you, from this address, left at this spot". And `platform.ts` is the laminated card next to the phone that lists the few things a guest may ask for — and what to do instead if you are not in a hotel at all (browser mode).

---

## 4. Step by step: what happens when… (the traces)

### 4.1 Life of a start-up (dev mode and built app)

1. **Dev:** you run `npm run tauri dev` ([package.json:12](../../package.json#L12) maps `tauri` to the Tauri CLI). The CLI reads [tauri.conf.json](../../src-tauri/tauri.conf.json), runs `build.beforeDevCommand` = `npm run dev` ([tauri.conf.json:7](../../src-tauri/tauri.conf.json#L7)), which starts Vite on port 5173. Vite's port is fixed with `strictPort: true` ([vite.config.ts:10-11](../../vite.config.ts#L10)) because the conf file hard-codes `devUrl: "http://localhost:5173"` ([tauri.conf.json:8](../../src-tauri/tauri.conf.json#L8)).
2. The CLI compiles the Rust crate with Cargo (first time: minutes; later: seconds). While Cargo compiles, Vite must NOT watch `src-tauri/` — Cargo locks DLLs in `target/` and the watcher would crash with `EBUSY` (the OS error code for "file is busy/locked") on Windows; see the comment at [vite.config.ts:12-15](../../vite.config.ts#L12).
3. The compiled host runs `main()` ([main.rs:13](../../src-tauri/src/main.rs#L13)): builds the app, opens the window, points the webview at `devUrl`.
4. **Built app:** `npm run tauri build` runs `beforeBuildCommand` = `npm run build` ([tauri.conf.json:9](../../src-tauri/tauri.conf.json#L9)) which type-checks and bundles to `dist/`, then Cargo compiles the host with the `dist/` files embedded (`frontendDist: "../dist"`, [tauri.conf.json:10](../../src-tauri/tauri.conf.json#L10)), then the bundler writes an `.msi` ([tauri.conf.json:31](../../src-tauri/tauri.conf.json#L31)).
5. In both cases the webview loads the page, Tauri injects `__TAURI_INTERNALS__`, and [platform.ts:18-19](../../src/platform/platform.ts#L18) evaluates `isTauri = true` once at module load. Everything else in the app branches on that constant.

What is async: everything after step 3 (the webview loads the page on its own time). What is saved: nothing yet. What is undoable: nothing.

### 4.2 Life of "frontend asks Rust for an environment variable"

> **Phase 8 (Q3): this flow is GONE from the code.** `env_var` was removed from `main.rs`; the key is the declared secret `docs.openrouterApiKey`, read by `resolveOpenRouterKey()` (see §5.6) and stored through the Phase 7 `secret_*` keychain commands. The trace below — and the `env_var` mentions left in the §3 diagram — are kept as the guide's worked example of a custom command round-trip over IPC: the MECHANICS are identical for the `secret_*` commands.

User action *(historical)*: in the Documents tab, a script was imported but no HOOK/BODY headers were found; the user clicks **Structure with AI (OpenRouter)** ([DocsView.tsx:852](../../src/docs/DocsView.tsx#L852)).

```text
 DocsView button ──► useDocs.aiStructure(docId)  (docsStore.ts:299)
                         │
                         │ if (isTauri)
                         ▼
                 invoke<string|null>("env_var", { name: "OPENROUTER_API_KEY" })   docsStore.ts:306
                         │   (JSON message over IPC)
   ───────────── webview │ ─────────────────────────────────── Rust host ───────
                         ▼
                 ACL check: app-defined command, no app manifest → allowed
                         ▼
                 fn env_var(name: String) -> Option<String>        main.rs:9-11
                     std::env::var(name).ok()
                         │  Some("sk-…") → JSON "sk-…"   /  None → JSON null
   ───────────── Rust    │ ─────────────────────────────────── webview ─────────
                         ▼
                 key === null → toast("OPENROUTER_API_KEY not found…")  docsStore.ts:311-314
                 else → fetch("https://openrouter.ai/…", Authorization: Bearer key)  docsStore.ts:318
```

1. `aiStructure` starts with `key = null` ([docsStore.ts:303](../../src/docs/docsStore.ts#L303)). Only `if (isTauri)` does it call `invoke` ([docsStore.ts:304-310](../../src/docs/docsStore.ts#L304)). Any error from invoke is swallowed into `key = null`.
2. `invoke` serialises the arguments `{ name: "OPENROUTER_API_KEY" }` to JSON and hands them to `window.__TAURI_INTERNALS__.invoke` ([core.js:202](../../node_modules/@tauri-apps/api/core.js#L202)). This is the IPC message.
3. The Rust side receives the message, looks up the command name `env_var` in the handler made by `generate_handler![env_var]` ([main.rs:17](../../src-tauri/src/main.rs#L17)), turns the JSON `name` into a Rust `String`, and calls the function at [main.rs:9-11](../../src-tauri/src/main.rs#L9). `Option<String>` becomes JSON `"value"` or `null`.
4. Back in the webview the Promise resolves. **In browser mode `isTauri` is false, the invoke is skipped, and the toast always says the key was not found.** So the AI button only works in the desktop app.

What is async: `invoke` is a Promise. Nothing is saved or undoable in this step; the result of the later `fetch` is handled in chapter 12.

Why does the app not need a permission for `env_var` in `capabilities/default.json`? Because Tauri only applies the ACL to plugin commands, or to app commands when the app has defined its own permission manifest, or to requests from remote (non-local) pages — see the comment in the Tauri source ([tauri-2.11.5/src/webview/mod.rs, "Check ACL on plugin commands, when the app defined its ACL manifest, or when the request comes from a non-local (remote) origin"]). This app defines no app-level permissions (the generated [acl-manifests.json](../../src-tauri/gen/schemas/acl-manifests.json) has no app entry), so `env_var` is reachable from the local page without any capability line.

### 4.3 Life of "frontend plays a local video" (the asset protocol)

User action: a clip was dropped onto the canvas earlier (see 4.4); now the user hovers its card, and the card shows a `<video>`.

```text
 AssetNode.tsx:90  <video src={toMediaSrc(d.path, d.ephemeral)} …>
                         │
                         ▼
 platform.ts:22-25  toMediaSrc(path, ephemeral)
        ephemeral || !isTauri ? path                      (browser: path is already blob:…)
                              : convertFileSrc(path)      (desktop)
                         │
                         ▼
 core.js:235        window.__TAURI_INTERNALS__.convertFileSrc(path, "asset")
                         │   on Windows: `http://asset.localhost/` + encodeURIComponent(path)
                         ▼
                 "http://asset.localhost/C%3A%5Cclips%5Ca.mp4"
                         │
   WebView2 issues an HTTP GET (with a Range: header for video) to that URL
   ───────────── webview │ ─────────────────────────────────── Rust host ───────
                         ▼
   asset protocol handler (tauri::protocol::asset::get_response)
        1. percent-decode the path
        2. SafePathBuf::new(path)   → 403 if the path is malformed
        3. scope.is_allowed(path)   → 403 unless tauri.conf.json scope matches  (["**"] matches everything)
        4. File::open(path)         → 404 if missing
        5. sniff the MIME type from the first 8 KB
        6. if Range header: read only that slice, answer 206 Partial Content (max ~1 MB per answer)
           else: stream the whole file, 200
   ───────────── Rust    │ ─────────────────────────────────── webview ─────────
                         ▼
   WebView2 decodes the bytes with its own codecs and paints frames
```

1. `toMediaSrc` is the single decision point ([platform.ts:22-25](../../src/platform/platform.ts#L22)). Callers: [AssetNode.tsx:90,94](../../src/canvas/nodes/AssetNode.tsx#L90) (hover video and image poster), [controller.ts:363](../../src/state/controller.ts#L363) (the offscreen probe that makes the poster), [libraryFs.ts:233,235](../../src/library/libraryFs.ts#L233) (library playback) and [canvasBridge.ts:70](../../src/library/canvasBridge.ts#L70) (fetching the bytes of a session file). (A fifth caller, `displayable.ts`, fed the old right panel / player modal; it was cut down to `isDisplayable` in Phase 0 and no longer builds URLs.)
2. `convertFileSrc` is NOT implemented in the npm package; the package just calls the injected function ([core.js:234-236](../../node_modules/@tauri-apps/api/core.js#L234)). The injected function (in the Tauri crate's `scripts/core.js`) does `encodeURIComponent(filePath)` and, because the OS name is `windows`, builds `http://asset.localhost/<encoded>` (it would be `asset://localhost/<encoded>` on macOS/Linux, and `https://asset.localhost/…` only if `useHttpsScheme` were set in the window config — it is not).
3. The Rust side answers like a small web server (`SafePathBuf` in step 2 is Tauri's guard that rejects any path containing `..`; `403` means "forbidden", `404` means "not found"). Two facts matter for this app: the **scope check** (step 3 above) is what `assetProtocol.scope: ["**"]` in [tauri.conf.json:25](../../src-tauri/tauri.conf.json#L25) feeds, and **Range support** is what lets `<video>` seek/scrub without downloading the whole file. Also the `protocol-asset` Cargo feature ([Cargo.toml:12](../../src-tauri/Cargo.toml#L12)) must be on, or the handler does not exist at all — the comment on line 11 says exactly this.
4. Decoding happens in WebView2. That is why some `.mkv`/HEVC files show an error card even though they are valid files ([README.md:188](../../README.md#L188)): the Rust side never looks at the video content; it just ships bytes.

What is async: the HTTP fetch and decode. Nothing is saved or undoable here.

### 4.4 Life of "the OS drops a file onto the window"

User action: drags `a.mp4` from Explorer and lets go over the canvas.

```text
  Explorer ──drag──► WebView2 window
                        │  Tauri's native drag-drop handler (dragDropEnabled: true) catches it
                        │  and emits the event "tauri://drag-drop" with { paths, position }
   ──────── Rust host   │ ─────────────────────────────────── webview ──────────
                        ▼
  platform.ts:81-93   getCurrentWebview().onDragDropEvent(event => …)
                        │  ignore enter/over/leave, keep type === "drop"         (line 83)
                        │  client = position / window.devicePixelRatio            (lines 84-86)
                        │  files  = paths.map(p => ({ path: p, name: baseName(p), ephemeral: false }))  (87-91)
                        ▼
  FlowCanvas.tsx:393  listenForOsFileDrops((files, client) => ingestFiles(files, rf.screenToFlowPosition(client)))
                        ▼
  controller.ts:303   ingestFiles → filterMedia (platform.ts:33) → addAssetPlaceholders → queue probes
                        ▼
  (chapter 07/08)      placeholder cards appear instantly; posters fill in as the queue runs
```

1. The window's `dragDropEnabled: true` ([tauri.conf.json:18](../../src-tauri/tauri.conf.json#L18)) tells Tauri to install its own OS-level drop handler. That handler is the only way to get a **real path** (`C:\…\a.mp4`) — an HTML5 `drop` event in a browser only gives you a `File` object, never a path.
2. `listenForOsFileDrops` ([platform.ts:77-121](../../src/platform/platform.ts#L77)) is installed once in a `useEffect` in [FlowCanvas.tsx:376-398](../../src/canvas/FlowCanvas.tsx#L376) and its return value is the cleanup function.
3. Inside, `getCurrentWebview().onDragDropEvent(...)` ([platform.ts:81-82](../../src/platform/platform.ts#L81)) subscribes to four Tauri events at once (enter/over/drop/leave — see [webview.js:548-578](../../node_modules/@tauri-apps/api/webview.js#L548)). The app only reacts to `type === "drop"` ([platform.ts:83](../../src/platform/platform.ts#L83)).
4. **Physical → CSS pixels.** Tauri hands over a `PhysicalPosition` ([webview.js:574](../../node_modules/@tauri-apps/api/webview.js#L574)). On a 150 % scaled Windows display, a drop at physical (1500, 900) is CSS (1000, 600). Line 84-86 divides by `window.devicePixelRatio` ("Tauri reports a *physical* position; convert to CSS pixels."). Without this, drops would land further right/down the more the display is scaled.
5. The subscription is async (the `.then` at [platform.ts:94-97](../../src/platform/platform.ts#L94)). The `disposed` flag handles the race (two things finishing in an unpredictable order) where React unmounts the canvas before the subscription Promise resolves: if that happens, the freshly received `un` function is called right away.
6. `ingestFiles` ([controller.ts:405](../../src/state/controller.ts#L405)) calls `filterMedia` ([platform.ts:33-36](../../src/platform/platform.ts#L33)) to drop non-media files and toast the count, then creates placeholder nodes and queues probes. That mutation is undoable and autosaved (chapter 04); the probing is queued (chapter 08).

**Browser fallback** ([platform.ts:104-120](../../src/platform/platform.ts#L104)): a classic HTML5 `dragover`/`drop` pair on `window`. The files become `URL.createObjectURL(f)` blob URLs with `ephemeral: true`; the card later shows a "session" badge ([AssetNode.tsx:99](../../src/canvas/nodes/AssetNode.tsx#L99)) and the file is gone after reload.

### 4.5 Life of "Import media" (the native file dialog)

User action: clicks **Import** in the dock ([DockBar.tsx:57](../../src/canvas/DockBar.tsx#L57)) → `importViaPicker` ([controller.ts:324-318](../../src/state/controller.ts#L324)) → `pickMediaFiles` ([platform.ts:39-67](../../src/platform/platform.ts#L39)).

1. Desktop: `openDialog({ multiple: true, title: "Import media", filters: [...] })` ([platform.ts:41-47](../../src/platform/platform.ts#L41)). Under the hood this is `invoke("plugin:dialog|open", { options })` ([plugin-dialog index.js:85](../../node_modules/@tauri-apps/plugin-dialog/dist-js/index.js#L85)). The Rust side checks the ACL (`dialog:default` includes `allow-open`), shows the Windows file picker, and resolves with a string, an array of strings, or `null` if cancelled. Line 48 normalises all three into an array; line 49 maps each path into a `DroppedFile` with `ephemeral: false`.
2. Browser: creates a hidden `<input type="file" multiple accept="video/*,image/*">`, clicks it, and resolves with blob URLs marked `ephemeral: true` ([platform.ts:52-66](../../src/platform/platform.ts#L52)). Note: if the user cancels the browser dialog, `onchange` never fires and the Promise never resolves — the caller just waits forever (harmless, but worth knowing).
3. Other callers of `pickMediaFiles`: adding reference images/videos to a generator ([genFeature.ts:477](../../src/gen/genFeature.ts#L477), [genFeature.ts:538](../../src/gen/genFeature.ts#L538)). Those are chapter 10's business.

### 4.6 Life of "the Library reads a directory" (the fs plugin end to end)

User action: Library tab → **Add directory** → `useLibrary.addDirectory` ([libraryStore.ts:312-313](../../src/library/libraryStore.ts#L312)) → `pickLibraryRoot` → later `scanRoot`.

```text
  pickLibraryRoot (libraryFs.ts:86-109; desktop branch 87-92)
      openDialog({ directory: true, multiple: false })  → "D:\\broll"        [dialog:allow-open]
  scanRoot (libraryFs.ts:155-177)
      walkDesktop (118-132)
          readDir(dir)                                                         [fs:allow-read-dir **]
          for each entry: skip dot-files; recurse into dirs;
          for media files: stat(childAbs) → size                               [fs:allow-stat **]
      for each found file: fingerprintPath (55-64)
          open(absPath, { read: true })  → file handle (a "resource id")       [fs:allow-open **]
          readAt: file.seek(offset) + file.read(buf)  (43-53)                  [fs:allow-seek, fs:allow-read]
          sha256 over (first 128 KB + last 128 KB + size)   → content id
          file.close()
  readRootManifest (181-196)
      exists(path) → readTextFile(path)                                        [fs:allow-exists **, fs:allow-read-text-file **]
  writeRootManifest (199-208)
      writeTextFile(manifestPath, JSON)                                        [fs:allow-write-text-file **]
```

1. Every one of those calls is an `invoke("plugin:fs|…")` under the hood; e.g. `readDir` → `plugin:fs|read_dir` ([index.js:418](../../node_modules/@tauri-apps/plugin-fs/dist-js/index.js#L418)), `stat` → `plugin:fs|stat` ([index.js:583](../../node_modules/@tauri-apps/plugin-fs/dist-js/index.js#L583)), `open` → `plugin:fs|open` ([index.js:346](../../node_modules/@tauri-apps/plugin-fs/dist-js/index.js#L346)), `file.read` → `plugin:fs|read` ([index.js:172](../../node_modules/@tauri-apps/plugin-fs/dist-js/index.js#L172)), `file.seek` → `plugin:fs|seek` ([index.js:219](../../node_modules/@tauri-apps/plugin-fs/dist-js/index.js#L219)).
2. The square brackets above name the permission in [capabilities/default.json](../../src-tauri/capabilities/default.json) that makes the call legal. Remove `fs:allow-read-dir` and `readDir` rejects with "not allowed by ACL".
3. The path separator logic in `walkDesktop` ([libraryFs.ts:122-123](../../src/library/libraryFs.ts#L122)) — use `\` if the directory string already contains one — is how the frontend builds Windows paths without any Rust `path.join`. `readDir` gives only `name` + `isDirectory` + `isFile` (+ `isSymlink`), not full paths.
4. What is saved: the manifest `.broll-library.json` inside the scanned folder (desktop only) and the items in IndexedDB (chapter 11). Undoable: no. Async: all of it, with `onProgress` callbacks ([libraryFs.ts:166,174](../../src/library/libraryFs.ts#L166)).

**Browser fallback**: `showDirectoryPicker()` (the File System Access API — a Chromium-only browser feature that lets a page ask the user for a folder and read its files without ever seeing real paths) and in-memory maps of `File` handles ([libraryFs.ts:78-80, 93-108, 134-152](../../src/library/libraryFs.ts#L78)). Roots are marked `ephemeral: true` and die with the session.

### 4.7 Life of "Save this media to disk" (right panel)

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).* The right panel's **Download** button was the only caller of the `save` dialog and of `writeFile`/`copyFile` for a single node; the live way to get media onto disk is the Library's export (section 5.10).

---

## 5. File by file

### 5.1 `src-tauri/src/main.rs` — the whole Rust side (20 lines)

**(a) Purpose.** Build and run the Tauri application: one window, two plugins, one command.

**(b) Exports / items.**

| Item | Lines | What it does | Who uses it |
| --- | --- | --- | --- |
| file comment | [1-3](../../src-tauri/src/main.rs#L1) | States the design rule: "the Rust side is deliberately minimal. Everything (probing, thumbnails, storage) happens in the webview; Rust only provides the window, the asset protocol for local file playback, and the file-open dialog." | you, the reader |
| `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` | [4](../../src-tauri/src/main.rs#L4) | A crate-level attribute (a `#![...]` note for the compiler that applies to the whole program). In a release build (`debug_assertions` off) it marks the exe as a *windows-subsystem* program, so Windows does not open a black console window next to the app. In debug builds the console stays, which is handy for `println!` output. | the Rust compiler |
| *(removed in Phase 8, Q3)* `fn env_var` | — | The original example command read allow-listed environment variables for the Documents key. Phase 8 removed it — the webview never reads the environment; the table today is the four `secret_*` keychain commands (Phase 7). | — |
| `fn main()` | [13-20](../../src-tauri/src/main.rs#L13) | Builds and runs the app (see below). | the OS, on launch |

**(c) The important internal logic — `main()` line by line.**

- `tauri::Builder::default()` ([14](../../src-tauri/src/main.rs#L14)) — starts with a default configuration. Everything configured in `tauri.conf.json` (windows, security, bundle) is pulled in later by `generate_context!()`.
- `.plugin(tauri_plugin_dialog::init())` ([15](../../src-tauri/src/main.rs#L15)) — registers the dialog plugin. After this, the frontend may `invoke("plugin:dialog|open")`, `plugin:dialog|save`, `plugin:dialog|message` etc. — if the capability allows it.
- `.plugin(tauri_plugin_fs::init())` ([16](../../src-tauri/src/main.rs#L16)) — registers the file-system plugin: `plugin:fs|read_dir`, `stat`, `exists`, `open`, `read`, `seek`, `read_file`, `read_text_file`, `write_file`, `write_text_file`, `copy_file`, `mkdir`, and more.
- `.setup(|app| { gateway::start(app); Ok(()) })` — *(new in Phase 10)* the app's FIRST setup hook. `gateway::start` (in `src-tauri/src/gateway.rs`) picks a port near 8517 with a plain std bind loop, mints the per-launch bearer token (uuid v4), `.manage()`s the shared state the two gateway commands read, and spawns ONE background thread that owns a tokio runtime running an axum HTTP server on 127.0.0.1 — the MCP agent gateway (see `docs/handbook/agent-gateway.md`). `main()` itself stays synchronous.
- `.invoke_handler(tauri::generate_handler![secret_set, …, gateway::agent_response, gateway::get_agent_info, gateway::agent_selftest])` — `generate_handler!` is a macro that builds a lookup table "command name → function". Seven rows since Phase 10 (Phase 7 added the four `secret_*` keychain commands; Phase 8 removed `env_var`; Phase 10 added `agent_response` — the webview answering one forwarded gateway request — `get_agent_info` — the ONLY door the token leaves Rust through, feeding Settings → Agent — and `agent_selftest`, the loopback health probe the Settings button uses because a webview fetch to 127.0.0.1 would be CORS-blocked). To add a command: write the function, mark it `#[tauri::command]`, list it here.
- `.run(tauri::generate_context!())` ([18](../../src-tauri/src/main.rs#L18)) — `generate_context!()` is a macro that, at compile time, reads `tauri.conf.json`, the capability files and the icons, and bakes them into the binary. `.run(...)` opens the window and blocks until the app exits.
- `.expect("error while running B-Roll Canvas")` ([19](../../src-tauri/src/main.rs#L19)) — if `run` fails (it returns an error instead of looping), crash with that message.

**(d) Gotchas.**
- *(updated in Phase 10)* There is still no `lib.rs`, but there IS a `setup` hook, managed state and Rust→webview event emission now — all inside `gateway.rs` (`tauri::Manager` for `.manage()`, `tauri::Emitter` for `emit("agent://request", …)`). `main.rs` itself stays a thin builder chain.
- Notice there is no `serde` import in this file even though `serde` and `serde_json` are in `Cargo.toml` (see 5.3).
- `std::env::var` reads the environment **of the running process**. If you set `OPENROUTER_API_KEY` in a terminal and launch the app from the Start menu, the app will not see it; set it as a user/system variable or launch from that same terminal.

### 5.2 `src-tauri/tauri.conf.json` — the window and security configuration

**(a) Purpose.** Tell Tauri what the app is called, how to build the frontend, what the window looks like, what the webview may load, and how to package the installer.

**(b) Every key.**

| Key | Line | Value | Meaning for this app |
| --- | --- | --- | --- |
| `$schema` | [2](../../src-tauri/tauri.conf.json#L2) | `https://schema.tauri.app/config/2` | Editor autocomplete/validation. Says this is a Tauri **v2** config. |
| `productName` | [3](../../src-tauri/tauri.conf.json#L3) | `"B-Roll Canvas"` | Name of the exe and the installer. |
| `version` | [4](../../src-tauri/tauri.conf.json#L4) | `"0.1.0"` | App version shown by the installer; also the MSI upgrade version. Matches `package.json` and `Cargo.toml`. |
| `identifier` | [5](../../src-tauri/tauri.conf.json#L5) | `"com.tavio.brollcanvas"` | Reverse-domain unique ID. Windows uses it to name the app-data folder (WebView2 keeps IndexedDB etc. under it) and to recognise upgrades. Changing it later makes Windows treat the app as a different program — the old IndexedDB would look "gone". |
| `build.beforeDevCommand` | [7](../../src-tauri/tauri.conf.json#L7) | `"npm run dev"` | What `tauri dev` runs first (starts Vite). |
| `build.devUrl` | [8](../../src-tauri/tauri.conf.json#L8) | `"http://localhost:5173"` | Where the webview loads from in dev mode. Must match Vite's port ([vite.config.ts:5,10-11](../../vite.config.ts#L5)). |
| `build.beforeBuildCommand` | [9](../../src-tauri/tauri.conf.json#L9) | `"npm run build"` | What `tauri build` runs first (`tsc --noEmit && vite build`, [package.json:8](../../package.json#L8)). |
| `build.frontendDist` | [10](../../src-tauri/tauri.conf.json#L10) | `"../dist"` | The folder whose files get embedded into the exe for production. Relative to `src-tauri/`. |
| `app.windows[0].title` | [15](../../src-tauri/tauri.conf.json#L15) | `"B-Roll Canvas"` | Window title bar text. |
| `app.windows[0].width/height` | [16-17](../../src-tauri/tauri.conf.json#L16) | `1500` × `940` | Initial size in logical (CSS) pixels. No `label` is given, so the window gets Tauri's default label `main` — which is the label the capability file targets ([capabilities/default.json:4-6](../../src-tauri/capabilities/default.json#L4)). |
| `app.windows[0].dragDropEnabled` | [18](../../src-tauri/tauri.conf.json#L18) | `true` | Turn on Tauri's native OS drag-drop handler. **This is what gives the app real file paths on drop.** The cost, in the words of [platform.ts:6-10](../../src/platform/platform.ts#L6): "on Windows it also swallows HTML5 drag events inside the webview. That is why the dock uses a pointer-ghost drag (see canvas/dockDrag.ts) instead of HTML5 draggable, and why nothing else in the app may rely on HTML5 DnD." Tauri's own config docs agree: "Disabling it is required to use HTML5 drag and drop on the frontend on Windows" (tauri-utils `config.rs`, doc comment on `drag_drop_enabled`). (`true` is also Tauri's default; writing it out makes the decision visible.) |
| `app.security.csp` | [22](../../src-tauri/tauri.conf.json#L22) | `null` | No Content Security Policy is injected. See "what CSP is" below. |
| `app.security.assetProtocol.enable` | [24](../../src-tauri/tauri.conf.json#L24) | `true` | Turn on the `asset` protocol handler in the host (together with the `protocol-asset` Cargo feature). |
| `app.security.assetProtocol.scope` | [25](../../src-tauri/tauri.conf.json#L25) | `["**"]` | Which paths the protocol may serve. `**` is a glob meaning "any path at any depth" — every file on every drive the user can read. |
| `bundle.active` | [30](../../src-tauri/tauri.conf.json#L30) | `true` | Build an installer when running `tauri build`. |
| `bundle.targets` | [31](../../src-tauri/tauri.conf.json#L31) | `["msi"]` | Only the Windows MSI installer (no NSIS `.exe` installer, no macOS/Linux targets). |
| `bundle.icon` | [32](../../src-tauri/tauri.conf.json#L32) | `["icons/icon.ico", "icons/icon.png"]` | App icons; the files live in `src-tauri/icons/` (there are also `32x32.png`, `128x128.png`, `128x128@2x.png` in that folder, not referenced here). |

**(c) What CSP is and what `null` means.** A CSP is a rule string the page carries, like `default-src 'self'; img-src 'self' asset: http://asset.localhost`. The webview then refuses to load anything the rule does not allow — which protects you if an attacker manages to inject a `<script src="https://evil">` into your page. `csp: null` means Tauri injects no such rule, so the page may load scripts, styles, fonts, images and `fetch()` from anywhere. Evidence this app relies on that freedom: [index.html:6-11](../../index.html#L6) loads Google Fonts from `fonts.googleapis.com`, and [docsStore.ts:318](../../src/docs/docsStore.ts#L318) calls `https://openrouter.ai`. With a strict CSP those would have to be allow-listed explicitly (and `http://asset.localhost` would have to be allowed under `img-src`/`media-src`, as the `convertFileSrc` doc comment warns at [core.js:206-207](../../node_modules/@tauri-apps/api/core.js#L206)). The risk: since the page can also reach `invoke` and the fs plugin, any injected script would have the same disk powers the app has. The page only ever renders its own code plus text the user typed, and the one remote response it parses (OpenRouter JSON) is parsed as data, not executed — so the practical exposure is small, but `null` is the most permissive setting (my reading: convenient during development, worth tightening before wider distribution).

**(d) What the asset protocol is, in plain words.** The webview is a browser; a browser will not load `file:///C:/clips/a.mp4` into a `<video>` from a page served over `http://`. So Tauri registers its own mini web server inside the host process, reachable at `http://asset.localhost/` on Windows, and `convertFileSrc("C:\clips\a.mp4")` produces `http://asset.localhost/C%3A%5Cclips%5Ca.mp4`. When WebView2 fetches that URL, the host decodes the path, checks it against `assetProtocol.scope`, opens the file, and streams bytes back with proper `Content-Type` and `Range` support (see 4.3). **`scope: ["**"]` means the mini web server will serve any readable file on the machine to the page.** That is exactly what this app needs — users drop clips from anywhere — but it also means a malicious script inside the page could read any file. Combined with `csp: null` this is the single biggest security trade-off in the project (section 7.4).

**(e) Gotchas.** The `version` is repeated in three places (`tauri.conf.json`, `Cargo.toml`, `package.json`). There is no `app.withGlobalTauri`, so `window.__TAURI__` is NOT defined; only the npm packages (`@tauri-apps/api`, plugins) and the internal `__TAURI_INTERNALS__` exist. No `devCsp`, no `trayIcon`, no second window.

### 5.3 `src-tauri/Cargo.toml`, `build.rs`, `Cargo.lock`, `.gitignore`, `gen/`, `icons/`

**(a) Purpose.** Declare the Rust crate and its dependencies.

**(b) Every line of [Cargo.toml](../../src-tauri/Cargo.toml).**

| Line | Content | Meaning |
| --- | --- | --- |
| [1-5](../../src-tauri/Cargo.toml#L1) | `[package] name = "broll-canvas"`, `version`, `description`, `edition = "2021"` | Crate metadata. `edition` = which Rust language edition. |
| [7-8](../../src-tauri/Cargo.toml#L7) | `[build-dependencies] tauri-build = { version = "2", features = [] }` | A crate used only by `build.rs` (no optional features turned on). It generates the Windows resource data (icon, manifest) and the ACL/permission schemas into `gen/`. |
| [11](../../src-tauri/Cargo.toml#L11) | comment: "`protocol-asset` powers convertFileSrc so the webview can play local files." | The reason for the feature on the next line. |
| [12](../../src-tauri/Cargo.toml#L12) | `tauri = { version = "2", features = ["protocol-asset"] }` | The Tauri runtime itself. Cargo features are optional compile-time switches; `protocol-asset` compiles in the asset protocol handler. Without it, `assetProtocol.enable: true` in the conf has nothing to enable. The lockfile resolved this to tauri 2.11.5. |
| [13](../../src-tauri/Cargo.toml#L13) | `tauri-plugin-dialog = "2"` | Native dialogs (open/save/message). Rust half of `@tauri-apps/plugin-dialog`. Resolved 2.7.1 (the npm side is `^2.7.1`, [package.json:17](../../package.json#L17)). |
| [14](../../src-tauri/Cargo.toml#L14) | `tauri-plugin-fs = "2"` | File system. Rust half of `@tauri-apps/plugin-fs`. Resolved 2.5.1; the npm side is pinned exactly `2.5.1` ([package.json:18](../../package.json#L18)) — the two halves of a plugin must agree on command names/argument shapes, so pinning is sensible. |
| [15](../../src-tauri/Cargo.toml#L15) | `serde = { version = "1", features = ["derive"] }` | Rust's serialisation library. |
| [16](../../src-tauri/Cargo.toml#L16) | `serde_json = "1"` | JSON for serde. |

About `serde`/`serde_json`: `main.rs` does not import either. They are part of the standard Tauri project template (you need them as soon as a command takes or returns your own struct). I found no direct use in this crate's own code; the `#[tauri::command]` glue uses Tauri's own `ipc::CommandArg` machinery. So today they are template leftovers, harmless, and will be needed the moment someone adds a richer command.

**(c) The other files in `src-tauri/`.**
- [build.rs](../../src-tauri/build.rs) — three lines: `fn main() { tauri_build::build() }`. Cargo runs it before compiling `main.rs`.
- `Cargo.lock` — the exact resolved versions (tauri 2.11.5, wry 0.55.1 — the webview abstraction, tao 0.35.3 — the windowing layer, webview2-com 0.38.2 — the Windows WebView2 bindings). Commit it; it makes builds reproducible.
- `.gitignore` — ignores `target` (Cargo's build output, gigabytes) and `gen` (generated schemas).
- `gen/schemas/` — generated by `tauri-build`: `acl-manifests.json` (every permission every plugin offers), `capabilities.json` (your capabilities, resolved), `desktop-schema.json`/`windows-schema.json` (JSON schemas for editor validation of capability files). Useful for *reading* what a permission really allows; never edit by hand.
- `icons/` — `icon.ico`, `icon.png`, `32x32.png`, `128x128.png`, `128x128@2x.png`.
- `B Roll Software.code-workspace` — a VS Code workspace file pointing two folders up; unrelated to the build.
- `target/` — Cargo build output (not source).

### 5.4 `src-tauri/capabilities/default.json` — the key card (ACL)

**(a) Purpose.** Say which Tauri permissions the `main` window's webview gets. In Tauri v2 **every plugin command is denied unless a capability grants it.** This file is loaded by `generate_context!()` at compile time, so changing it needs a rebuild.

**(b) Structure.** `identifier: "default"` ([2](../../src-tauri/capabilities/default.json#L2)), `description` ([3](../../src-tauri/capabilities/default.json#L3)), `windows: ["main"]` ([4-6](../../src-tauri/capabilities/default.json#L4)) — applies to the window labelled `main` (the only window), and `permissions: [...]` ([7-93](../../src-tauri/capabilities/default.json#L7)). A permission entry is either a plain string (`"fs:allow-read"`) or an object with `identifier` + `allow: [{ path: "**" }]` for commands that take a path and therefore need a **scope** (the path glob).

**(c) Every permission, what it unlocks, and who in `src/` needs it.**

| Permission (line) | Unlocks (plugin command) | Needed by |
| --- | --- | --- |
| `core:default` ([8](../../src-tauri/capabilities/default.json#L8)) | The default sets of all core modules: `core:app`, `core:event`, `core:image`, `core:menu`, `core:path`, `core:resources`, `core:tray`, `core:webview`, `core:window` (this list is generated by Tauri's own `build.rs` — the `define_default_permission_set` function). Two pieces of it are actually used: **`core:event:default`** (`allow-listen`/`allow-unlisten`/`allow-emit`/`allow-emit-to` — only the first two matter here), which `getCurrentWebview().onDragDropEvent` relies on, and **`core:resources:default`** (`allow-close`), which is what lets `file.close()` in `libraryFs.ts` release an open file handle (`plugin:resources\|close`). | [platform.ts:81-82](../../src/platform/platform.ts#L81), [libraryFs.ts:62](../../src/library/libraryFs.ts#L62) |
| `dialog:default` ([9](../../src-tauri/capabilities/default.json#L9)) | `allow-open`, `allow-save`, `allow-message` (from the plugin's `permissions/default.toml`). | `open` dialogs: [platform.ts:41](../../src/platform/platform.ts#L41), [libraryFs.ts:88](../../src/library/libraryFs.ts#L88), [exporter.ts:28](../../src/library/exporter.ts#L28), [galleryStore.ts:104](../../src/gallery/galleryStore.ts#L104) (no UI caller since Phase 0), [promptsStore.ts:209](../../src/prompts/promptsStore.ts#L209). `save` dialog: no caller since Phase 0 (it belonged to the removed right panel). `message` is unused — I found no caller. |
| `fs:default` ([10](../../src-tauri/capabilities/default.json#L10)) | `create-app-specific-dirs`, `read-app-specific-dirs-recursive`, and `deny-default` (which denies the WebView2 data folder on Windows). Read/mkdir access to the app's own config/data/cache/log folders. | Nothing in `src/` uses app-specific dirs; the app never asks Tauri for `$APPDATA`. Kept as the template default. The `deny-default` part matters: even though every other scope below is `**`, Tauri's **deny** rules win over allow rules, so the frontend still cannot read the WebView2 profile folder (where its own IndexedDB lives). |
| `fs:allow-read-dir` with `path: "**"` ([11-18](../../src-tauri/capabilities/default.json#L11)) | `read_dir` — list a folder. | `readDir` in [libraryFs.ts:119](../../src/library/libraryFs.ts#L119) (library scan) and [galleryStore.ts:54](../../src/gallery/galleryStore.ts#L54) (gallery scan — no UI caller since Phase 0). |
| `fs:allow-stat` `**` ([19-26](../../src-tauri/capabilities/default.json#L19)) | `stat` — size, dates, is-dir. | [libraryFs.ts:128](../../src/library/libraryFs.ts#L128) (file size for the fingerprint), [canvasBridge.ts:51](../../src/library/canvasBridge.ts#L51). |
| `fs:allow-exists` `**` ([27-34](../../src-tauri/capabilities/default.json#L27)) | `exists`. | [libraryFs.ts:185](../../src/library/libraryFs.ts#L185) (is there a manifest?). |
| `fs:allow-open` `**` ([35-42](../../src-tauri/capabilities/default.json#L35)) | `open` — get a file handle (a numeric "resource id" that lives in the Rust process). | [libraryFs.ts:56](../../src/library/libraryFs.ts#L56). |
| `fs:allow-read-text-file` `**` ([43-50](../../src-tauri/capabilities/default.json#L43)) | `read_text_file`. | [libraryFs.ts:186](../../src/library/libraryFs.ts#L186) (read manifest JSON). |
| `fs:allow-write-text-file` `**` ([51-58](../../src-tauri/capabilities/default.json#L51)) | `write_text_file`. | [libraryFs.ts:202](../../src/library/libraryFs.ts#L202) (write manifest JSON). |
| `fs:allow-read` ([59](../../src-tauri/capabilities/default.json#L59)) | `read` on an already-open handle. No path scope because it takes a handle, not a path. | `file.read` in [libraryFs.ts:48](../../src/library/libraryFs.ts#L48). |
| `fs:allow-seek` ([60](../../src-tauri/capabilities/default.json#L60)) | `seek` on an open handle. | `file.seek` in [libraryFs.ts:44](../../src/library/libraryFs.ts#L44). |
| `fs:allow-write-file` `**` ([61-68](../../src-tauri/capabilities/default.json#L61)) | `write_file` (and, per the generated manifest, also `open` and `write`). | `writeFile` in [exporter.ts:154,161](../../src/library/exporter.ts#L154). |
| `fs:allow-copy-file` `**` ([69-76](../../src-tauri/capabilities/default.json#L69)) | `copy_file`. | `copyFile` in [exporter.ts:166](../../src/library/exporter.ts#L166). |
| `fs:allow-mkdir` `**` ([77-84](../../src-tauri/capabilities/default.json#L77)) | `mkdir`. | **Unused** — I grepped `src/` for `mkdir` and found no caller. Granted but idle. |
| `fs:allow-read-file` `**` ([85-92](../../src-tauri/capabilities/default.json#L85)) | `read_file` — whole file as bytes. | `readFile` in [promptsStore.ts:216](../../src/prompts/promptsStore.ts#L216) (example images for prompts). |

**(d) Gotchas.**
- Permission names are `plugin:permission`. `fs:allow-read-dir` is the fs plugin's `allow-read-dir`. The full menu is in [gen/schemas/acl-manifests.json](../../src-tauri/gen/schemas/acl-manifests.json).
- Handle-based commands (`read`, `seek`) cannot be path-scoped, because by the time you call them the path check already happened at `open`.
- The scopes here are all `**`. This is the deliberate "users' clips can be anywhere" choice, the same as the asset protocol scope. A tighter alternative (e.g. only folders the user picked in a dialog) would need runtime scope extension, which Tauri's dialog plugin can do but this app does not use.
- Adding a new fs call in the frontend that is not listed here fails at runtime with "Command plugin:fs|xyz not allowed by ACL" (release) or a longer explanation (debug) — not at compile time. Tests do not catch it either (tests never load Tauri, see 5.14).

### 5.5 `src/platform/platform.ts` — the official Tauri-vs-browser seam

**(a) Purpose.** Hide "are we in Tauri or in a browser?" behind four small helpers so the rest of the canvas code never has to ask. The header comment says it, and also explains the Windows drag-drop constraint ([platform.ts:1-11](../../src/platform/platform.ts#L1)).

**(b) Exports.**

| Export | Lines | What it does | Callers |
| --- | --- | --- | --- |
| `isTauri: boolean` | [18-19](../../src/platform/platform.ts#L18) | `typeof window !== "undefined" && "__TAURI_INTERNALS__" in window`. Evaluated once at import. True inside the Tauri webview (dev or built), false in Chrome and in Node/vitest. | [docsStore.ts:9](../../src/docs/docsStore.ts#L9), [canvasBridge.ts:14](../../src/library/canvasBridge.ts#L14), [exporter.ts:14](../../src/library/exporter.ts#L14), [libraryFs.ts:14](../../src/library/libraryFs.ts#L14), [libraryStore.ts:15](../../src/library/libraryStore.ts#L15), [LibraryView.tsx:47](../../src/library/LibraryView.tsx#L47), [promptsStore.ts:13](../../src/prompts/promptsStore.ts#L13) |
| `toMediaSrc(path, ephemeral?)` | [22-25](../../src/platform/platform.ts#L22) | Returns `path` unchanged when `ephemeral` or not Tauri (it is already a `blob:` URL), else `convertFileSrc(path)`. | [AssetNode.tsx:90,94](../../src/canvas/nodes/AssetNode.tsx#L90), [controller.ts:363](../../src/state/controller.ts#L363), [libraryFs.ts:233,235](../../src/library/libraryFs.ts#L233), [canvasBridge.ts:70](../../src/library/canvasBridge.ts#L70) |
| `filterMedia(files)` | [33-36](../../src/platform/platform.ts#L33) | Keep files whose name has a known media extension (`kindFromName` from `utils/format.ts`, explained in chapter 04); return `{ kept, ignored }`. Pure; no Tauri. | [controller.ts:314](../../src/state/controller.ts#L314) |
| `pickMediaFiles()` | [39-67](../../src/platform/platform.ts#L39) | Native multi-file dialog (desktop) or `<input type=file>` (browser) → `DroppedFile[]`. | [controller.ts:325](../../src/state/controller.ts#L325), [genFeature.ts:477,538](../../src/gen/genFeature.ts#L477) |
| `interface DropHandler` | [69-71](../../src/platform/platform.ts#L69) | `(files, client: {x,y}) => void` — the callback shape for drops. | `listenForOsFileDrops` |
| `listenForOsFileDrops(onDrop)` | [77-121](../../src/platform/platform.ts#L77) | Subscribe to OS file drops (Tauri event) or HTML5 drops (browser); returns an unsubscribe function. | [FlowCanvas.tsx:377](../../src/canvas/FlowCanvas.tsx#L377) |

Not exported: `baseName(p)` ([27-30](../../src/platform/platform.ts#L27)) — last segment after `\` or `/`.

**(c) Internal logic worth knowing.**
- Imports ([12-14](../../src/platform/platform.ts#L12)): `convertFileSrc` from `@tauri-apps/api/core`, `getCurrentWebview` from `@tauri-apps/api/webview`, `open as openDialog` from `@tauri-apps/plugin-dialog`. These imports are safe in a browser — the modules load fine; only *calling* them would fail — which is why `isTauri` guards every call.
- `pickMediaFiles` desktop branch: `filters` restrict the dialog to `mp4 mov webm m4v mkv jpg jpeg png webp gif bmp` ([45](../../src/platform/platform.ts#L45)); `picked` may be `string | string[] | null` and line 48 normalises.
- `listenForOsFileDrops` desktop branch: see trace 4.4. Note the `disposed` race guard ([79-80, 94-97](../../src/platform/platform.ts#L79)).
- Browser branch of drops: `dragover` must call `preventDefault()` or the browser will not allow the drop at all ([105](../../src/platform/platform.ts#L105)).

**(d) Gotchas.**
- **The header comment at line 2 — "The ONLY file that talks to Tauri" — is stale.** Six other files import `@tauri-apps/*` directly: `docsStore.ts`, `galleryStore.ts`, `canvasBridge.ts`, `exporter.ts`, `libraryFs.ts`, `promptsStore.ts`. None of them is a React component — the one component that did import Tauri, `RightPanel.tsx`, was removed in Phase 0 (together with `galleryMedia.ts`, which brought the count down from eight). The *canvas* slice still obeys the rule; the Library/Prompts/Docs slices (and the retired Gallery's store) call Tauri themselves.
- One file re-implements `isTauri` locally instead of importing it: [galleryStore.ts:39](../../src/gallery/galleryStore.ts#L39). Same expression, same result; just duplication. (`galleryMedia.ts` had a second copy until Phase 0.)
- `isTauri` is computed at import time. In vitest (Node, no `window`), it is `false`, so any code path under `if (isTauri)` is invisible to tests.

### 5.6 `src/docs/docsStore.ts` — *(updated in Phase 8)* the key comes from the settings service

> Phase 8 (Q3): `aiStructure` calls `resolveOpenRouterKey()` (`src/docs/openrouterKey.ts`), which reads ONLY the declared secret `docs.openrouterApiKey` — `invoke("env_var")` is gone. The paragraphs below describe the pre-Phase-8 round-trip and are kept for the IPC mechanics.

**(a) Purpose of the Tauri part.** Fetch `OPENROUTER_API_KEY` from the host's environment so the Documents tab can call OpenRouter. (Everything else in this 740-line file is chapter 12.)

**(b) The call.** `import { invoke } from "@tauri-apps/api/core"` ([8](../../src/docs/docsStore.ts#L8)), `import { isTauri }` ([9](../../src/docs/docsStore.ts#L9)). Inside the store action `aiStructure` ([299](../../src/docs/docsStore.ts#L299)): lines [304-310](../../src/docs/docsStore.ts#L304) do `invoke<string | null>("env_var", { name: "OPENROUTER_API_KEY" })` inside try/catch. The generic `<string | null>` is only a TypeScript hint; the real shape comes from Rust's `Option<String>`.

**(c) Gotcha.** This is the only custom-command call in the whole app, and the only place where a secret enters the webview. In browser mode there is no way to provide the key, so the feature is desktop-only by construction.

### 5.7 `src/gallery/galleryMedia.ts` — `convertFileSrc` for gallery images (removed in Phase 0)

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).* Its only importers were the removed `GalleryView.tsx` and `GalleryDock.tsx`; it carried a private copy of `isTauri` and called `convertFileSrc` directly. The live equivalent for any disk path is `toMediaSrc` (5.5).

### 5.8 `src/gallery/galleryStore.ts` — folder pick + recursive image scan (only the Tauri part)

**(a) Purpose of the Tauri part.** Let the user add an image folder and scan it recursively for image files. Note: since Phase 0 removed `GalleryView.tsx`, **nothing in `src/` imports this store** (one test, `tests/batchOps.test.ts`, imports its pure `canvasImages` helper, which is why the file stays); the calls below are still compiled in but unreachable from the UI.

**(b) The calls.** `readDir` from `@tauri-apps/plugin-fs` ([11](../../src/gallery/galleryStore.ts#L11)), `open as openDialog` from `@tauri-apps/plugin-dialog` ([12](../../src/gallery/galleryStore.ts#L12)), local `isTauri` ([39](../../src/gallery/galleryStore.ts#L39)).
- `walkImages(dir, out)` ([53-62](../../src/gallery/galleryStore.ts#L53)): `readDir(dir)`, skip dot-files, build the child path with the same `\`-or-`/` trick as the library, recurse into directories, push files matching `IMG_EXT` ([38](../../src/gallery/galleryStore.ts#L38)). No `stat` here — the gallery does not fingerprint, it keys items by absolute path.
- `addRoot` ([102-110](../../src/gallery/galleryStore.ts#L102)): `if (!isTauri) return;` — **no browser fallback at all**; then `openDialog({ directory: true, title: "Add an image folder to the Gallery" })`, save the root to IndexedDB, `rescan()`.
- `rescan` ([112-153](../../src/gallery/galleryStore.ts#L112)): `if (!isTauri) return;`, then for each root `walkImages`, add new files, delete vanished ones. A root that fails to read (`catch` at 125-127) is simply skipped — its items drop out.

Callers: none since Phase 0 (they were `GalleryView.tsx:88,91`, deleted). The rest of the file (`publish`, now marked DEPRECATED, `canvasImages`, `imageIdentity`) is chapter 13.

**(c) Gotcha.** Unlike the Library, the Gallery's folder features were silently no-ops in browser mode — the buttons existed but did nothing. Since Phase 0 the buttons do not exist at all.

### 5.9 `src/library/canvasBridge.ts` — "Send to Library" uses `stat`

**(a) Purpose.** Move a video from the canvas into the Library, fingerprinting it so duplicates collapse.

**(b) Export.** `sendToLibrary(nodeId)` ([17-95](../../src/library/canvasBridge.ts#L17)), called from the canvas context menu ([FlowCanvas.tsx:329](../../src/canvas/FlowCanvas.tsx#L329)).

**(c) The Tauri part.** `import { stat } from "@tauri-apps/plugin-fs"` ([8](../../src/library/canvasBridge.ts#L8)). For an `asset` node with a real path (`isTauri && !d.ephemeral`, [50](../../src/library/canvasBridge.ts#L50)): `stat(d.path)` for the size ([51-52](../../src/library/canvasBridge.ts#L51)), then `fingerprintPath(d.path, size)` ([53](../../src/library/canvasBridge.ts#L53)) which opens/seeks/reads via plugin-fs (5.11), and `ingestExternal` with `absPath: d.path` — the Library keeps a *reference* to the file on disk, not a copy. Otherwise (generated clips, or browser/session files) the bytes are fetched as a blob (`fetch(toMediaSrc(d.path, d.ephemeral))`, [70](../../src/library/canvasBridge.ts#L70)) and stored in the blob store. Note that the `fetch` in desktop mode for a non-ephemeral path would go through the asset protocol — but that branch is only taken when `!isTauri || d.ephemeral`, so in practice it fetches a blob URL.

**(d) Gotcha.** `stat` returns a `FileInfo` whose `size` is typed as a plain `number` (I checked `plugin-fs`'s `index.d.ts`); the `Number(info.size)` wrapper at [52](../../src/library/canvasBridge.ts#L52) is just defensive — `libraryFs.ts:129` does the same.

### 5.10 `src/library/exporter.ts` — write and copy files into a chosen folder

**(a) Purpose.** Export the selected library items to a folder: byte-copy untouched originals, or re-render trimmed ones with `MediaRecorder` and write the `.webm`.

**(b) Exports.**

| Export | Lines | What it does | Callers |
| --- | --- | --- | --- |
| `interface ExportProgress` | [20-24](../../src/library/exporter.ts#L20) | `{ total, done, current }` for the progress UI. | `libraryStore.exportBrolls` |
| `pickExportFolder()` | [26-30](../../src/library/exporter.ts#L26) | Browser: returns the literal string `"downloads"` (no folder concept). Desktop: `openDialog({ directory: true, multiple: false, title: "Export b-rolls into…" })` → path or `null`. | [libraryStore.ts:450](../../src/library/libraryStore.ts#L450) |
| `exportItems(items, roots, destDir, onProgress)` | [126-178](../../src/library/exporter.ts#L126) | The loop described below. | [libraryStore.ts:454](../../src/library/libraryStore.ts#L454) |

Internals: `joinOut` ([32-35](../../src/library/exporter.ts#L32)) joins with `\` or `/`; `extOf` ([37-39](../../src/library/exporter.ts#L37)); `downloadBlob` ([41-48](../../src/library/exporter.ts#L41)) browser `<a download>`; `renderEdited` ([51-117](../../src/library/exporter.ts#L51)) — pure browser media APIs (offscreen `<video>`, `<canvas>`, `AudioContext`, `MediaRecorder`), no Tauri; `hasRealEdit` ([119-124](../../src/library/exporter.ts#L119)).

**(c) The Tauri calls inside `exportItems`.**
- edited clip → `renderEdited` → `writeFile(joinOut(destDir, filename), new Uint8Array(await blob.arrayBuffer()))` ([154](../../src/library/exporter.ts#L154)) — bytes travel from the webview to Rust over IPC and Rust writes them. Needs `fs:allow-write-file`.
- canvas-generated clip (bytes in the blob store) → `writeFile` ([161](../../src/library/exporter.ts#L161)).
- untouched original on disk → `copyFile(copyAbs, joinOut(destDir, filename))` ([166](../../src/library/exporter.ts#L166)) — the bytes never enter the webview; Rust copies disk-to-disk. Needs `fs:allow-copy-file`. Browser → `downloadBlob(filename, await (await fetch(src)).blob())` ([167](../../src/library/exporter.ts#L167)).

**(d) Gotcha.** `renderEdited` is realtime (a 10-second clip takes 10 seconds) — the comment at [exporter.ts:6-8](../../src/library/exporter.ts#L6) says so. This is a direct result of "no ffmpeg in Rust": trimming has to be done by playing the video in the webview.

### 5.11 `src/library/libraryFs.ts` — all library I/O, both platforms

**(a) Purpose.** The header ([1-11](../../src/library/libraryFs.ts#L1)) says it: desktop uses plugin-fs (recursive `readDir`, `stat`, seek+read for the head/tail fingerprint, manifest read/write); browser uses the File System Access API with session-only handles. Fingerprint = SHA-256(first 128 KB + last 128 KB + size) — "the fclones/rmlint trick" (two well-known duplicate-file finders that hash only the ends of big files for speed) — so identical files get the same id.

**(b) Exports.**

| Export | Lines | What it does (Tauri calls in bold) | Callers |
| --- | --- | --- | --- |
| `fingerprintPath(absPath, size)` | [55-64](../../src/library/libraryFs.ts#L55) | **`open(absPath, {read:true})`**, `readAt` head and tail (**`seek`**, **`read`**), SHA-256, **`close`** in `finally`. | `scanRoot` ([171](../../src/library/libraryFs.ts#L171)), [canvasBridge.ts:53](../../src/library/canvasBridge.ts#L53) |
| `fingerprintBlob(file)` | [66-73](../../src/library/libraryFs.ts#L66) | Same hash from a `Blob` via `slice`. No Tauri. | `scanRoot` ([172](../../src/library/libraryFs.ts#L172)), [canvasBridge.ts:31,71](../../src/library/canvasBridge.ts#L31) |
| `pickLibraryRoot()` | [86-109](../../src/library/libraryFs.ts#L86) | Desktop: **`openDialog({directory:true})`** → `LibraryRoot`. Browser: `showDirectoryPicker()` → ephemeral root + handle in `browserRoots`. | [libraryStore.ts:313](../../src/library/libraryStore.ts#L313) |
| `interface ScanProgress` | [113-116](../../src/library/libraryFs.ts#L113) | `{ found, hashed }`. | `libraryStore` |
| `scanRoot(root, onProgress?)` | [155-177](../../src/library/libraryFs.ts#L155) | `walkDesktop` (**`readDir`**, **`stat`**) or `walkBrowser`; then fingerprint each; emit progress. | [libraryStore.ts:177](../../src/library/libraryStore.ts#L177) |
| `readRootManifest(root)` | [181-196](../../src/library/libraryFs.ts#L181) | Desktop: **`exists`** + **`readTextFile`**; browser: `getFileHandle`. Any error → `null`. | [libraryStore.ts:182](../../src/library/libraryStore.ts#L182) |
| `writeRootManifest(root, manifest)` | [199-208](../../src/library/libraryFs.ts#L199) | Desktop only: **`writeTextFile`** pretty JSON; browser returns `false`. | [libraryStore.ts:114,191,508](../../src/library/libraryStore.ts#L114) |
| `downloadJson(filename, data)` | [211-219](../../src/library/libraryFs.ts#L211) | Browser download of JSON. No Tauri. | [libraryStore.ts:511](../../src/library/libraryStore.ts#L511), [DocsView.tsx:832](../../src/docs/DocsView.tsx#L832) |
| `itemSrc(item, roots)` | [224-246](../../src/library/libraryFs.ts#L224) | Playable URL: blob-store poster URL if the clip's bytes are stored; else first live location → **`toMediaSrc(absPath or root+relPath)`** on desktop; blob URL from `browserFiles` in browser. | [libraryStore.ts:127,145](../../src/library/libraryStore.ts#L127), [LibraryView.tsx:326,412,419,1018](../../src/library/LibraryView.tsx#L326), [exporter.ts:148](../../src/library/exporter.ts#L148), [DocsView.tsx:579-579](../../src/docs/DocsView.tsx#L579) |

Internals: `CHUNK = 128 KB` ([21](../../src/library/libraryFs.ts#L21)); `sha256Hex` ([25-35](../../src/library/libraryFs.ts#L25)) uses `crypto.subtle` (the browser's built-in cryptography API — no Tauri involved); `sizeBytes` ([37-41](../../src/library/libraryFs.ts#L37)); `readAt` ([43-53](../../src/library/libraryFs.ts#L43)) loops `file.read` until the buffer is full or `read` returns `null`/`0`; `browserRoots/browserFiles/browserUrls` maps ([78-80](../../src/library/libraryFs.ts#L78)); `walkDesktop` ([118-132](../../src/library/libraryFs.ts#L118)); `walkBrowser` ([134-152](../../src/library/libraryFs.ts#L134)).

**(c) Why the handle-based API.** `open` + `seek` + `read` lets the app read 256 KB of a 2 GB file instead of the whole thing. With only `readFile` (whole file over IPC) scanning a folder of big clips would be far slower and would push gigabytes through the IPC channel. That is why the capability file needs `fs:allow-open`, `fs:allow-seek` and `fs:allow-read` in addition to `fs:allow-read-file`.

**(d) Gotchas.** `walkDesktop` skips names starting with `.` ([121](../../src/library/libraryFs.ts#L121)) — hidden-by-convention files and the manifest's own folder-mates. `readDir` is not recursive by itself; the recursion is in the app. Errors from `readDir` on an unreadable sub-folder are not caught inside `walkDesktop` — they bubble up to `scanRoot`'s caller, the `runScan` helper in [libraryStore.ts:174-196](../../src/library/libraryStore.ts#L174) (called by `addDirectory` and `rescanRoot`), whose `try/finally` only clears the "scanning…" label — the error itself is not caught there (chapter 11).

### 5.12 `src/panels/RightPanel.tsx` — save dialog + `writeFile`/`copyFile` (removed in Phase 0)

*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17 ([17-kernel-and-plugins.md](17-kernel-and-plugins.md)).* It was the one React component that imported Tauri directly (`save` dialog, `writeFile`, `copyFile`) and the third copy of the "download a blob" helper; with it gone, no component imports `@tauri-apps/*` and no code calls the `save` dialog.

### 5.13 `src/prompts/promptsStore.ts` — pick images + `readFile` (only the Tauri part)

**(a) Purpose of the Tauri part.** Let the user attach example images to a prompt version; the bytes go into the shared blob store under `promptimg:` keys.

**(b) The calls.** `open as openDialog` ([9](../../src/prompts/promptsStore.ts#L9)), `readFile` ([10](../../src/prompts/promptsStore.ts#L10)), `isTauri` ([13](../../src/prompts/promptsStore.ts#L13)). In `addImages` ([206-244](../../src/prompts/promptsStore.ts#L206)): desktop → `openDialog({ multiple: true, filters: [png jpg jpeg webp] })` ([209-213](../../src/prompts/promptsStore.ts#L209)), then for each path `readFile(path)` → `Uint8Array` → `new Blob([...], { type })` where the MIME type is guessed from the extension ([216-219](../../src/prompts/promptsStore.ts#L216)). Browser → `<input type=file accept="image/*">` ([222-229](../../src/prompts/promptsStore.ts#L222)). Then, for both: `getStorage().setPoster(blobKey, blob)` + `primePosterUrl` (chapter 08). Called from [PromptsView.tsx:257](../../src/prompts/PromptsView.tsx#L257).

**(c) Gotcha.** Here the whole image crosses IPC as bytes (`readFile`), unlike videos which are streamed through the asset protocol. Fine for images; it is why there is `fs:allow-read-file` in the capability.

### 5.14 Where tests stand (brief; chapter 15 owns tests)

`vitest` runs in `environment: "node"` ([vite.config.ts:24](../../vite.config.ts#L24)) and only includes `tests/**/*.test.ts` ([vite.config.ts:26](../../vite.config.ts#L26)). No test imports `platform.ts` or any `@tauri-apps/*` module (I grepped `tests/` — zero hits). Since `window` is undefined in Node, `isTauri` would be `false` anyway. **So nothing in this chapter is covered by automated tests; the desktop paths can only be checked by running `npm run tauri dev`.**

---

## 6. How this part talks to the rest of the app

### 6.1 The complete table of Tauri API call sites in `src/`

| File:line | API (npm package) | Under the hood | Purpose | Browser-mode fallback |
| --- | --- | --- | --- | --- |
| [platform.ts:18](../../src/platform/platform.ts#L18) | `"__TAURI_INTERNALS__" in window` | injected object | detect Tauri | `false` |
| [platform.ts:24](../../src/platform/platform.ts#L24) | `convertFileSrc` (`@tauri-apps/api/core`) | asset protocol URL | `<video>/<img>` src for disk paths | return the blob URL as-is |
| [platform.ts:41](../../src/platform/platform.ts#L41) | `open` (`plugin-dialog`) | `plugin:dialog\|open` | Import media picker | `<input type=file>` |
| [platform.ts:81-82](../../src/platform/platform.ts#L81) | `getCurrentWebview().onDragDropEvent` (`@tauri-apps/api/webview`) | listen `tauri://drag-*` events | OS file drops with real paths | HTML5 `dragover`/`drop` → blob URLs |
| [docsStore.ts:306](../../src/docs/docsStore.ts#L306) | `invoke("env_var")` (`@tauri-apps/api/core`) | custom command → `main.rs:9` | read `OPENROUTER_API_KEY` | skipped; toast "not found" |
| [galleryStore.ts:54](../../src/gallery/galleryStore.ts#L54) | `readDir` (`plugin-fs`) | `plugin:fs\|read_dir` | recursive image scan (no UI caller since Phase 0) | none (`rescan` returns early) |
| [galleryStore.ts:104](../../src/gallery/galleryStore.ts#L104) | `open({directory:true})` (`plugin-dialog`) | `plugin:dialog\|open` | add image folder (no UI caller since Phase 0) | none (`addRoot` returns early) |
| [canvasBridge.ts:51](../../src/library/canvasBridge.ts#L51) | `stat` (`plugin-fs`) | `plugin:fs\|stat` | size for fingerprint | fetch blob + `fingerprintBlob` |
| [exporter.ts:28](../../src/library/exporter.ts#L28) | `open({directory:true})` | `plugin:dialog\|open` | choose export folder | returns `"downloads"` |
| [exporter.ts:154,161](../../src/library/exporter.ts#L154) | `writeFile` (`plugin-fs`) | `plugin:fs\|write_file` | write rendered/stored `.webm` | `<a download>` |
| [exporter.ts:166](../../src/library/exporter.ts#L166) | `copyFile` (`plugin-fs`) | `plugin:fs\|copy_file` | lossless copy of original | fetch + `<a download>` |
| [libraryFs.ts:44](../../src/library/libraryFs.ts#L44) | `file.seek` (`plugin-fs`) | `plugin:fs\|seek` | jump to head/tail | `Blob.slice` |
| [libraryFs.ts:48](../../src/library/libraryFs.ts#L48) | `file.read` | `plugin:fs\|read` | read 128 KB chunk | `Blob.slice` |
| [libraryFs.ts:56](../../src/library/libraryFs.ts#L56) | `open(path,{read:true})` | `plugin:fs\|open` | get file handle | n/a |
| [libraryFs.ts:62](../../src/library/libraryFs.ts#L62) | `file.close()` | `plugin:resources\|close` (resource drop) | release handle | n/a |
| [libraryFs.ts:88](../../src/library/libraryFs.ts#L88) | `open({directory:true})` (`plugin-dialog`) | `plugin:dialog\|open` | pick library folder | `showDirectoryPicker()` |
| [libraryFs.ts:119](../../src/library/libraryFs.ts#L119) | `readDir` | `plugin:fs\|read_dir` | recursive media scan | `handle.entries()` |
| [libraryFs.ts:128](../../src/library/libraryFs.ts#L128) | `stat` | `plugin:fs\|stat` | file size | `File.size` |
| [libraryFs.ts:185](../../src/library/libraryFs.ts#L185) | `exists` | `plugin:fs\|exists` | manifest present? | `getFileHandle().catch` |
| [libraryFs.ts:186](../../src/library/libraryFs.ts#L186) | `readTextFile` | `plugin:fs\|read_text_file` | read manifest | `File.text()` |
| [libraryFs.ts:202](../../src/library/libraryFs.ts#L202) | `writeTextFile` | `plugin:fs\|write_text_file` | write manifest | returns `false` |
| [libraryFs.ts:233,235](../../src/library/libraryFs.ts#L233) | `toMediaSrc` → `convertFileSrc` | asset protocol | library playback URL | cached blob URL |
| [promptsStore.ts:209](../../src/prompts/promptsStore.ts#L209) | `open({multiple:true})` (`plugin-dialog`) | `plugin:dialog\|open` | pick example images | `<input type=file>` |
| [promptsStore.ts:216](../../src/prompts/promptsStore.ts#L216) | `readFile` (`plugin-fs`) | `plugin:fs\|read_file` | image bytes | `File` object is already bytes |

The table has 24 rows in 7 files (`grep -rn '@tauri-apps' src` finds 13 import lines in those 7 files; before Phase 0 it was 9 files, with `galleryMedia.ts` and `RightPanel.tsx`). Indirect users of `isTauri` (no Tauri API call of their own, just a branch): [libraryStore.ts:106,191,505](../../src/library/libraryStore.ts#L106) (write manifests only on desktop), [LibraryView.tsx:184,191,1310](../../src/library/LibraryView.tsx#L184) (tooltip text, "Browser demo" note, show absolute path). Those are the only two files that import `isTauri` without also calling a Tauri API (I grepped `src/`).

### 6.2 Contracts with other chapters

| This part → other part | Via what | Owner chapter |
| --- | --- | --- |
| platform → canvas ingestion | `listenForOsFileDrops` callback → `ingestFiles(files, flowPos)`; `pickMediaFiles` → `importViaPicker`; `filterMedia` | 04 (`controller.ts`), 07 (every way a node gets on the canvas) |
| platform → media pipeline | `toMediaSrc` gives the probe ([controller.ts:363](../../src/state/controller.ts#L363)) a URL it can load into an offscreen `<video>` | 08 |
| platform → canvas cards | `toMediaSrc` in `AssetNode.tsx` | 05 |
| Tauri fs + dialog → Library | `libraryFs.ts`, `exporter.ts`, `canvasBridge.ts` are called by `libraryStore.ts` actions | 11 |
| Tauri fs + dialog → Gallery / Prompts | `galleryStore.addRoot/rescan` (unreachable from the UI since Phase 0), `promptsStore.addImages` | 13 |
| Tauri command → Documents | `invoke("env_var")` in `docsStore.aiStructure` | 12 |
| Tauri conf → dock drag | `dragDropEnabled: true` forces `dockDrag.ts` to use pointer events ([dockDrag.ts:1-8](../../src/canvas/dockDrag.ts#L1)) | 06 |
| Tauri conf → build | `devUrl`/`frontendDist`/`beforeDevCommand` tie to Vite and npm scripts | 02 |
| storage (IndexedDB) | **not** Tauri: it lives in WebView2's own profile folder, keyed by `identifier` | 04 |

---

## 7. System design view

### 7.1 Pattern: thin host, fat webview ("all logic in the page")

The Rust side started as 20 lines of zero business logic ("the Rust side is deliberately minimal", [main.rs:1-3](../../src-tauri/src/main.rs#L1)); Phases 10–11 grew it into a small INFRASTRUCTURE host — the MCP gateway (`gateway.rs`) and the OS-worker supervisor + media-worker binary (`supervisor.rs`, Phase 11) — while the BUSINESS logic stays in the webview. Concretely Rust still does **not**: probe videos (an offscreen `<video>` in the webview, chapter 08), make thumbnails (a `<canvas>`), run ffmpeg (there is none — the worker protocol has the slot for it), store canvases (IndexedDB, chapter 04), or talk to generation APIs (`fetch` from the webview, chapter 09). What it DOES own now: the localhost agent ingress, and spawning/supervising worker processes (file hashing runs there when `kernel.workerHash` is on — with the webview as the byte-identical fallback).

Why (supported by the code and docs):
- **Browser demo mode must work.** [platform.ts:2-4](../../src/platform/platform.ts#L2): "…so the app also runs as a plain browser demo (`npm run dev` in Chrome)". If probing or storage were in Rust, Chrome could not run the app at all. [README.md:21-28](../../README.md#L21) sells this mode.
- **Portability: alternate backends, a future host shell.** [main.tsx:1-5](../../src/main.tsx#L1) and [storage.ts:1-6](../../src/storage/storage.ts#L1) say the whole app is one mountable component with a single `StorageAdapter` seam (chapter 04), so tests — or a future host shell — can mount it with a different backend. A frontend-only app can be dropped into another host; a pile of custom Rust commands could not. (The README now frames the next step as a kernel + plugin platform: [README.md:3](../../README.md#L3), [chapter 17](17-kernel-and-plugins.md).)
- **Fewer moving parts.** One command, two off-the-shelf plugins, nothing to keep in sync between Rust and TypeScript types.

Trade-offs (these are visible consequences, not guesses):
- Codec support = WebView2's codecs ([README.md:188](../../README.md#L188)). HEVC/`.mkv` may show an error card.
- Trim/speed export is a realtime `MediaRecorder` render ([exporter.ts:6-8](../../src/library/exporter.ts#L6)), not an instant ffmpeg cut.
- File bytes sometimes cross IPC (`writeFile`, `readFile`), which is slower than Rust reading/writing directly — mitigated by using `copyFile` (disk-to-disk in Rust) for untouched originals and the asset protocol (streamed, ranged) for playback.

### 7.2 Pattern: a platform seam (adapter) — with a caveat

`platform.ts` is an **adapter**: one small module with two implementations behind each function (Tauri / browser), chosen by the `isTauri` flag. The rest of the *canvas* code depends on `DroppedFile { path, name, ephemeral }` and never on Tauri types. You could swap Tauri for Electron by rewriting `platform.ts` alone — for the canvas slice.

The caveat: the later slices (Library, Prompts, Docs, and the retired Gallery's store) call `@tauri-apps/*` directly and each carries its own `if (isTauri)` branches. The seam is therefore **distributed** across seven files, not one (nine before Phase 0). The behaviour is still consistent (every call has a browser fallback or a clean early return), but the "only file" promise in the comment no longer holds. My reading: this is the natural drift of adding features fast; if a future host shell (or the platform conversion, chapter 17) ever needs to re-route file access, it will have to touch all seven files, and section 6.1 is the checklist.

### 7.3 Pattern: capability-based security (deny by default)

Tauri v2's ACL is an allow-list. The page cannot call `plugin:fs|remove`, `plugin:fs|rename`, `plugin:shell|...` or anything else not in [capabilities/default.json](../../src-tauri/capabilities/default.json) — not because the frontend is polite, but because the host refuses ([webview/mod.rs, "Command {} not allowed by ACL"]). What the design protects: even a bug or an injected script in the page cannot delete or rename files, cannot run programs, cannot open new windows. What it leaves open: read anywhere, write/copy anywhere, list anywhere (all `**`), open any dialog.

### 7.4 Security in plain words

1. **The page can read any file the user can** (asset protocol `**` + `fs:allow-read-*` `**`). That is required for "drop clips from anywhere". It means: trust the code you ship in `dist/`; a supply-chain attack on an npm dependency would have disk read access.
2. **The page can write/copy files anywhere** (`fs:allow-write-file`, `fs:allow-write-text-file`, `fs:allow-copy-file`, all `**`). Needed for exports and manifests; same caveat.
3. **No CSP** (`csp: null`) means the page may load scripts from anywhere. Today it loads fonts from Google and calls OpenRouter. A stricter CSP would be a cheap hardening step; it would need `http://asset.localhost` in `media-src`/`img-src`, `https://fonts.googleapis.com`/`fonts.gstatic.com` in `style-src`/`font-src`, and `https://openrouter.ai` (plus whatever chapter 09's engines call) in `connect-src`.
4. **The secret** is the declared `docs.openrouterApiKey` (Phases 7-8): it lives in the Windows Credential Manager behind the `secret_*` commands, and the `env_var` reader is GONE (Q3) — the webview never reads the environment, so no plugin can either. When the Documents tab USES the key it still enters the page as a string for the `Authorization: Bearer` header; moving that call into Rust stays a possible later hardening.
5. **Things the PAGE (mostly) cannot do**: no file deletion EXCEPT the scoped `fs:allow-remove` on `$APPDATA/plugins/**` (Phase 8, Q1 — Uninstall deletes a plugin folder, nothing else), no process spawning, no shell, no extra windows, no reading the WebView2 profile folder (`fs:default`'s `deny-default` — deny beats allow). Since Phase 11 the RUST HOST spawns the media-worker itself (`supervisor.rs`, `tokio::process`) — capabilities gate only webview→Rust calls, so this added ZERO capability entries and the webview still cannot spawn anything.
6. **Remote pages**: the ACL only applies custom-command freedom to the *local* page; a remote URL loaded in the webview would not get the app commands (the Tauri source comment says so). The app never navigates to a remote URL, so this is theoretical.

### 7.5 How to extend

- **Add a Rust command** (e.g. `read_clipboard_text`): write `#[tauri::command] fn read_clipboard_text() -> String {...}` in `main.rs`; add it to `generate_handler![env_var, read_clipboard_text]`; call `invoke("read_clipboard_text")` from TypeScript behind `if (isTauri)` with a browser fallback. No capability change needed for app commands (as long as no app-level permissions are ever defined).
- **Use a new fs command** (e.g. `rename`): add `{ "identifier": "fs:allow-rename", "allow": [{ "path": "**" }] }` to `capabilities/default.json`; rebuild; import `rename` from `@tauri-apps/plugin-fs` (`remove` is already granted since Phase 8, scoped to `$APPDATA/plugins/**` for plugin uninstall); guard with `isTauri`. Forgetting the capability fails only at runtime.
- **Add a plugin** (e.g. clipboard): `cargo add tauri-plugin-clipboard-manager`, `.plugin(tauri_plugin_clipboard_manager::init())` in `main.rs`, `npm i @tauri-apps/plugin-clipboard-manager`, add `clipboard-manager:default` to the capability.
- **Tighten the asset scope**: change `scope: ["**"]` to a list of folders, or keep `**` but add a CSP. Any path outside the scope then plays as a broken `<video>` (403 from the handler).
- **Second window**: add an entry to `app.windows` with a `label`, and a capability whose `windows` includes that label.
- **Add a worker binary** (Phase 11): a new cargo workspace member under `src-tauri/workers/` speaking the NDJSON protocol (`src/kernel/protocol/worker.ts` is the authority — hello/heartbeat/task/progress/result/log/shutdown), an entry in `bundle.externalBin` (Tauri appends the target triple + `.exe`; `scripts/build-worker.mjs` shows the copy step), and a spawn in `supervisor.rs`. Spawn from RUST, never via a shell plugin — zero capability entries, and the webview stays unable to run programs. See `docs/handbook/workers.md`.

---

## 8. Things that trip people up

1. **"ONLY file that talks to Tauri" is false** ([platform.ts:2](../../src/platform/platform.ts#L2)). Seven files import `@tauri-apps/*` (nine before Phase 0). Use the table in 6.1.
2. **HTML5 drag-and-drop is dead inside the app on Windows.** Because of `dragDropEnabled: true`, any future "drag this chip" feature must use pointer events like [dockDrag.ts](../../src/canvas/dockDrag.ts) ([README.md:187](../../README.md#L187): "Keep it that way for any future drag features."). It works in Chrome, so a feature can look fine in browser mode and silently not work in the desktop app.
3. **Physical vs CSS pixels.** Drop positions from Tauri must be divided by `devicePixelRatio` ([platform.ts:84-86](../../src/platform/platform.ts#L84)). If you ever use other Tauri position/size APIs (window size, cursor position), remember they are physical too.
4. **`isTauri` is decided once at import.** Tests (Node) and Chrome see `false`. Desktop-only paths are untested by vitest.
5. **Capabilities are compile-time.** Editing `capabilities/default.json` with the dev app running does nothing until the Rust side rebuilds (`tauri dev` usually notices and restarts; if not, restart it).
6. **Permission errors are runtime errors, with different text in debug vs release.** Debug: a long message naming the permission you need. Release: "Command plugin:fs|xyz not allowed by ACL".
7. **`env_var` reads the host process's environment.** Launching from Start menu vs from a terminal can give different results. There is no `.env` file loading anywhere.
8. **The asset protocol is NOT `file://`.** Never build `file:///C:/...` URLs; WebView2 will refuse them from the app origin. Always go through `toMediaSrc`/`convertFileSrc`.
9. **`convertFileSrc` URL-encodes the whole path**, so `C:\a b.mp4` becomes `C%3A%5Ca%20b.mp4`. If you ever need the path back, `decodeURIComponent` the last segment — but the app never does; it keeps the real path in `AssetNodeData.path` ([types.ts:119-120](../../src/types.ts#L119)) and makes the URL on demand.
10. **Codec errors are WebView2's, not the file's** ([README.md:188](../../README.md#L188)).
11. **`pickMediaFiles` in the browser never resolves on cancel** (no `onchange`). Harmless today because callers just `await` and nothing else waits on them.
12. **`fs:allow-mkdir` and `dialog` `message` are granted but unused** — not bugs, just slack in the key card.
13. **Two copies of the "download a blob" helper** (`downloadBlob` in `exporter.ts`, `downloadJson` in `libraryFs.ts`; a third, `browserDownload`, left with the right panel in Phase 0) and **one extra copy of `isTauri`** ([galleryStore.ts:39](../../src/gallery/galleryStore.ts#L39); `galleryMedia.ts` had another until Phase 0). Duplication, not divergence — but if one is fixed, fix all.
14. **Vite must ignore `src-tauri/`** ([vite.config.ts:12-20](../../vite.config.ts#L12)) — otherwise Cargo's locked DLLs crash the watcher on Windows.
15. **`identifier` is the app's identity on disk.** Changing `com.tavio.brollcanvas` would orphan the existing WebView2 profile and therefore all IndexedDB data.
16. **`serde`/`serde_json` in Cargo.toml look unused** from `main.rs`'s point of view; they are template defaults and become necessary with any struct-typed command.

---

## 9. Check yourself

1. **Q:** Which process runs `probeAndPoster` — the Rust host or the webview? **A:** The webview. Rust does no media work at all ([main.rs:1-3](../../src-tauri/src/main.rs#L1)).
2. **Q:** What does `invoke("env_var", { name })` end up calling, and why does it not need a line in `capabilities/default.json`? **A:** `fn env_var` at [main.rs:9](../../src-tauri/src/main.rs#L9); app-defined commands from the local page are allowed when the app has no ACL manifest of its own — only plugin commands are gated by the capability file.
3. **Q:** A user drops `D:\clips\x.mp4` on the canvas. Name the three layers the path passes through before a `<video>` can play it. **A:** Tauri `tauri://drag-drop` event → `listenForOsFileDrops` → `DroppedFile{path}`; later `toMediaSrc` → `convertFileSrc` → `http://asset.localhost/D%3A%5Cclips%5Cx.mp4`; the host's asset handler checks the `**` scope, opens the file and streams it with Range support.
4. **Q:** Why must `dragDropEnabled` stay `true`, and what does that cost? **A:** It is the only way to receive real file paths on drop; the cost is that HTML5 drag events are swallowed inside WebView2 on Windows, so internal drags use pointer events ([platform.ts:6-10](../../src/platform/platform.ts#L6)).
5. **Q:** Why divide the drop position by `window.devicePixelRatio`? **A:** Tauri reports physical pixels; the page and React Flow think in CSS pixels ([platform.ts:85](../../src/platform/platform.ts#L85)).
6. **Q:** Which permission lets `libraryFs.ts` read only the first and last 128 KB of a big file, and why is that better than `readFile`? **A:** `fs:allow-open` + `fs:allow-seek` + `fs:allow-read` (handle-based); it avoids shipping the whole file over IPC just to fingerprint it.
7. **Q:** What does `csp: null` allow, and name one thing in the app that relies on it today. **A:** It injects no Content Security Policy, so the page may load/fetch from anywhere; Google Fonts in `index.html` and the OpenRouter `fetch` rely on that.
8. **Q:** In browser mode, what happens when you click the Library's **Add directory**? **A:** It falls back to `showDirectoryPicker()` (the File System Access API) and keeps session-only handles ([libraryFs.ts:93-108](../../src/library/libraryFs.ts#L93)). Compare the retired Gallery's `addRoot`, which simply returned early when `!isTauri` ([galleryStore.ts:103](../../src/gallery/galleryStore.ts#L103)) — and which has had no button since Phase 0.
9. **Q:** You add `await remove(path)` from `@tauri-apps/plugin-fs` to delete a file. Will TypeScript or vitest warn you that it cannot work? **A:** No. Since Phase 8 it works INSIDE `$APPDATA/plugins/**` (the scoped grant behind plugin uninstall) and still fails everywhere else until you widen the capability and rebuild.
10. **Q:** How many `.tsx`/`.ts` files import `@tauri-apps/*`, and is any of them a React component? **A:** Seven: `platform.ts`, `docsStore.ts`, `galleryStore.ts`, `canvasBridge.ts`, `exporter.ts`, `libraryFs.ts`, `promptsStore.ts` — none is a component. (The one component that did, `RightPanel.tsx`, was removed in Phase 0 along with `galleryMedia.ts`.)
