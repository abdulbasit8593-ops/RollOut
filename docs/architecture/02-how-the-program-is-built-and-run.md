# Chapter 02 — How the program is built, compiled and run (Node, Vite, TypeScript, React, Tauri, Rust, cargo, MSI)

> **Files covered:** [package.json](../../package.json) · [package-lock.json](../../package-lock.json) (top level only) · [vite.config.ts](../../vite.config.ts) · [tsconfig.json](../../tsconfig.json) · [index.html](../../index.html) · [.gitignore](../../.gitignore) · [src/main.tsx](../../src/main.tsx) · [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) · [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml) · [src-tauri/build.rs](../../src-tauri/build.rs) · [src-tauri/src/main.rs](../../src-tauri/src/main.rs) · [src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json) · `src-tauri/gen/schemas/` (described, not read line by line) · [README.md](../../README.md) ("Run it", "Scripts", "Troubleshooting")
>
> **Read this after:** chapter 00 and chapter 01.   **Time to read:** ~45 min

---

## 1. What this part is for (plain words)

This chapter answers one question: **"When I type `npm run tauri dev` or `npm run tauri build`, what actually happens, in what order, and which file decides it?"**

The app is really two programs glued together. One is a **web page** (TypeScript + React) that Vite turns into plain HTML, JavaScript and CSS. The other is a **tiny desktop program** written in Rust that opens a window, puts a browser engine (WebView2) inside it, and shows that web page. Everything interesting — the canvas, storage, thumbnails — happens inside the web page. The Rust side is, in the words of its own comment, "deliberately minimal" ([main.rs:1-3](../../src-tauri/src/main.rs#L1)).

After this chapter you will know every script in `package.json`, every line of every config file, which tool runs when, where the output lands on disk, and how the same code knows whether it is running in Chrome (demo) or inside the desktop window.

One honest fact up front, because it explains a few scars you will still see: **until Phase 0 (28 August 2026) the release build was broken.** `npx tsc --noEmit` (the type check that `npm run build` starts with) failed with 7 errors in three *dead files* (files nothing imports): `src/canvas/NodeEditor.tsx`, `src/docs/SourceEditor.tsx` and `src/preview/PlayerModal.tsx`. They reached for store fields that no longer existed, so `npm run build` failed and therefore `npm run tauri build` failed too — while `npm run dev` and `npm run tauri dev` kept working, because Vite only strips types and never checks them. Phase 0 deleted the three files (the migration log in [chapter 17](17-kernel-and-plugins.md) lists them); today `tsc` is green, `npm run build` writes `dist/`, and a new script, `npm run check` (`tsc --noEmit && vitest run`), is the gate a pre-commit hook runs before every commit. Section 4.5 keeps the story of the old errors because it is the clearest example of how the type check and the bundler differ.

---

## 2. Words you need to know first

- **Node.js (Node)** — a program that runs JavaScript outside a browser. The build tools (Vite, TypeScript, the Tauri CLI) are JavaScript programs, so they need Node to run. The app itself does **not** run on Node; it runs in a browser engine.
- **npm** — the package manager that comes with Node. It downloads libraries ("packages") into `node_modules/` and runs the short commands listed under `"scripts"` in `package.json`.
- **package** / **dependency** — a library someone else wrote, downloaded by npm. A *dependency* is one the app needs at run time; a *devDependency* is one needed only while building or testing.
- **`node_modules/`** — the folder npm fills with downloaded packages. Never edited by hand, never committed to git.
- **lock file** (`package-lock.json`) — a record of the *exact* version of every package that was installed, so the next `npm install` gets the same versions.
- **semver range** — the `^` and `~` in front of a version. `^2.11.1` means "any 2.x.y that is at least 2.11.1". `~5.9.3` means "any 5.9.x that is at least 5.9.3". No symbol (like `2.5.1`) means "exactly this version".
- **TypeScript (TS)** — JavaScript plus types. Browsers cannot run it. A tool must either *check* it or *convert* it to JavaScript first.
- **type check** — reading the TypeScript code and verifying every value is used in a way its type allows. It finds mistakes but produces no files.
- **emit** — the act of a compiler *writing output files*. `tsc --noEmit` means "check, but write nothing".
- **transpile** — convert source code from one language or syntax to another (here: TypeScript/JSX → plain JavaScript) without running it.
- **bundle** / **bundler** — one program that reads all your source files and their imports and writes a few combined, minified files a browser can load fast. Vite is the bundler here (it uses esbuild and Rollup inside).
- **Vite** — the bundler and dev server used by this app. In dev it serves files one at a time and reloads them on edit. In build it bundles everything into `dist/`.
- **dev server** — a small local web server (here at `http://localhost:5173`) that serves your app while you edit it.
- **port** — a number on your computer that a server listens on. `5173` is Vite's default.
- **HMR (hot module replacement)** — when you save a file, the dev server pushes only that changed piece into the running page, without a full page reload. React "Fast Refresh" is HMR that also keeps component state.
- **file watcher** — the part of the dev server that watches the disk for changes. Vite uses a library called chokidar for this.
- **React** — a library for building user interfaces out of *components*.
- **component** — a function that returns a piece of UI (`<div>…</div>`). React calls it again whenever its inputs change.
- **JSX / TSX** — the `<Tag>` syntax inside JavaScript/TypeScript files. It is sugar for function calls and must be transpiled.
- **React root** — the single DOM element (`<div id="root">`) where React draws the whole app.
- **StrictMode** — a React helper used only in development that runs some code twice to catch bugs.
- **ES module (ESM)** — JavaScript files that use `import` / `export`. `"type": "module"` in `package.json` tells Node to treat `.js` files this way.
- **Rust** — a compiled, fast, memory-safe language. The desktop shell is written in it.
- **cargo** — Rust's package manager and build tool (like npm + the compiler in one). `Cargo.toml` lists Rust dependencies; `Cargo.lock` pins exact versions.
- **crate** — a Rust package (the Rust word for "library").
- **rustup** — the installer/updater for the Rust toolchain. It downloads `rustc` (the compiler) and `cargo`.
- **MSVC build tools** — Microsoft's C/C++ compiler and linker. On Windows, Rust's default toolchain (`x86_64-pc-windows-msvc`) needs them to link `.exe` files.
- **build script (`build.rs`)** — a small Rust program cargo runs *before* compiling your crate. It can generate code or Windows resources.
- **macro** — Rust code that runs at compile time and writes more code. `tauri::generate_context!()` is one.
- **Tauri** — a framework that lets a Rust program open a window with a browser engine inside and talk to the web page in it. Version 2 is used here.
- **webview** — a browser engine embedded inside a normal desktop window. No address bar, no tabs, just the page.
- **WebView2** — Microsoft's webview, built on the Edge/Chromium engine. It is what Tauri uses on Windows. The Rust crates `wry` (the webview wrapper) and `tao` (the window wrapper) sit between Tauri and WebView2.
- **IPC (inter-process communication)** — the way the web page and the Rust program send messages to each other. In Tauri the page calls `invoke("command_name", args)` and Rust runs a function marked `#[tauri::command]`.
- **Tauri command** — a Rust function the web page may call through IPC.
- **Tauri plugin** — an add-on crate (plus a matching npm package) that provides ready-made commands, e.g. file dialogs (`tauri-plugin-dialog`) or file reading/writing (`tauri-plugin-fs`).
- **capability / permission** — Tauri 2's allow-list. A JSON file says which window may call which commands on which paths. If a command is not allowed, the call fails.
- **asset protocol** — a special URL scheme (`asset://…` on most platforms, `http://asset.localhost/…` on Windows) that lets the webview load a file from the local disk. `convertFileSrc(path)` turns a disk path into such a URL.
- **CSP (Content Security Policy)** — a browser rule set that limits where a page may load scripts, images, etc. from. `csp: null` means "no such rule set".
- **`__TAURI_INTERNALS__`** — a hidden global object Tauri injects into the page before any of your code runs. Its presence is how the code knows it is inside Tauri.
- **blob URL / object URL** — a temporary `blob:http://…` address the browser gives to an in-memory file. It dies when the page reloads.
- **IndexedDB** — the browser's built-in database, used here for canvases and thumbnails. It lives inside the WebView2 profile folder in desktop mode and inside Chrome's profile in browser mode.
- **fake-indexeddb** — an npm package that provides an in-memory IndexedDB so tests can run under Node (which has no IndexedDB).
- **vitest** — the test runner. It uses Vite's config and understands TypeScript without a separate build step.
- **test environment** — the pretend world a test runs in. `node` means "plain Node, no browser DOM".
- **MSI** — a Windows installer file (`.msi`). Tauri builds it with the WiX toolset.
- **bundle (Tauri meaning)** — the step after compiling that wraps the `.exe` into an installer.
- **debug build / release build** — a debug build compiles fast and keeps checks and symbols; a release build optimizes for speed and size. cargo puts them in `target/debug/` and `target/release/`.
- **identifier** — the app's reverse-domain id (`com.tavio.brollcanvas`). Windows and Tauri use it to name the app's data folder.
- **`.gitignore`** — a list of files git must not track (downloaded packages, build outputs).
- **stray file** — a file in the repo that nothing imports. I flag these honestly in section 8.
- **dead file / dead code** — source code that is still in the repo but nothing imports or calls it. It does not run, but `tsc` still type-checks it (because `tsconfig.json` includes the whole `src/` folder). Three such files broke the build until Phase 0 removed them (section 4.5).
- **exit code** — the number a program hands back to the shell when it ends. `0` means "ok"; anything else means "failed". `a && b` runs `b` only if `a` exited with `0`.

---

## 3. The big picture

```text
                      YOUR SOURCE CODE (what you edit)
 ┌───────────────────────────────────────────┐   ┌──────────────────────────────────────┐
 │  FRONTEND WORLD  (TypeScript + React)     │   │  DESKTOP SHELL WORLD  (Rust)          │
 │                                           │   │                                      │
 │  index.html  ──▶ src/main.tsx ──▶ src/**  │   │  src-tauri/src/main.rs               │
 │  tsconfig.json   (how TS is checked)      │   │  src-tauri/Cargo.toml  (Rust deps)   │
 │  vite.config.ts  (how Vite serves/builds) │   │  src-tauri/build.rs    (pre-build)   │
 │  package.json    (npm scripts + JS deps)  │   │  src-tauri/tauri.conf.json (window,  │
 │                                           │   │        dev URL, dist folder, MSI)    │
 │                                           │   │  src-tauri/capabilities/default.json │
 └────────────────────┬──────────────────────┘   └──────────────────┬───────────────────┘
                      │ tools: Node + npm + Vite + tsc               │ tools: rustup + cargo + MSVC
                      ▼                                              ▼
 ┌───────────────────────────────────────────┐   ┌──────────────────────────────────────┐
 │ DEV:   http://localhost:5173 (Vite server)│   │ DEV:   target/debug/broll-canvas.exe  │
 │ BUILD: dist/  (index.html + assets/*.js   │   │ BUILD: target/release/broll-canvas.exe│
 │        + assets/*.css, all hashed)        │──▶│        (dist/ EMBEDDED inside it)     │
 └───────────────────────────────────────────┘   │        + target/release/bundle/msi/*  │
                                                 └──────────────────┬───────────────────┘
                                                                    │ at run time
                                                                    ▼
                                            ┌──────────────────────────────────────────┐
                                            │  A Windows window (tao) holding a        │
                                            │  WebView2 browser engine (wry) that      │
                                            │  shows the frontend page. The page talks │
                                            │  back to Rust over IPC (invoke) and      │
                                            │  loads disk files via the asset protocol.│
                                            └──────────────────────────────────────────┘
```

Walk through it left to right. On the **left** is the web app. You write TypeScript and React. Two tools look at it: `tsc` (the TypeScript compiler) only *checks* it, and Vite *serves* it in dev or *bundles* it into `dist/` for release. On the **right** is the Rust shell. cargo compiles `main.rs` plus the Tauri crates into an `.exe`. In a release build, the `dist/` folder from the left is **copied into the .exe** at compile time, so the final program is one self-contained file. At run time the `.exe` opens a window, starts WebView2 inside it, and WebView2 renders the embedded page exactly as Chrome would.

**The single most important fact of this chapter: the desktop app and the browser demo run the *same* frontend code. The only difference is whether a Tauri-made global object (`__TAURI_INTERNALS__`) exists in the page.**

**Analogy.** Think of a shop in a shopping mall. The *shop* (your React app) is the same whether it stands alone on a street (Chrome at `localhost:5173`) or inside the mall (the Tauri window). The *mall building* (Rust + WebView2) gives the shop a door, a roof, and a loading dock to the outside world (the file system, native dialogs). Vite is the interior decorator who assembles the shop. cargo is the construction company that builds the mall. `tauri.conf.json` is the lease contract that says which shop goes into which unit and how big the window is. `capabilities/default.json` is the security badge that says which back doors the shop staff may open.

**Which file decides what** (keep this table in mind while reading the traces):

| Question | Decided by |
| --- | --- |
| Which port does the dev server use? | [vite.config.ts:10-11](../../vite.config.ts#L10) (and `devUrl` in [tauri.conf.json:8](../../src-tauri/tauri.conf.json#L8) must agree) |
| What command starts the frontend before the window opens? | [tauri.conf.json:7](../../src-tauri/tauri.conf.json#L7) `beforeDevCommand` |
| What gets type-checked? | [tsconfig.json:16](../../tsconfig.json#L16) `include: ["src","tests"]` |
| Where does the production page go, and who picks it up? | Vite default `dist/` ← [tauri.conf.json:10](../../src-tauri/tauri.conf.json#L10) `frontendDist: "../dist"` |
| What is the window size/title? | [tauri.conf.json:15-17](../../src-tauri/tauri.conf.json#L15) |
| Which native things may the page do? | [capabilities/default.json](../../src-tauri/capabilities/default.json) + plugins mounted in [main.rs:15-16](../../src-tauri/src/main.rs#L15) |
| Which Rust functions can the page call? | [main.rs:17](../../src-tauri/src/main.rs#L17) `generate_handler![env_var]` |
| Can the page load a file from disk? | `protocol-asset` in [Cargo.toml:12](../../src-tauri/Cargo.toml#L12) + `assetProtocol` in [tauri.conf.json:23-26](../../src-tauri/tauri.conf.json#L23) |
| What installer is produced? | [tauri.conf.json:29-33](../../src-tauri/tauri.conf.json#L29) `bundle.targets: ["msi"]` |
| Which files are tests? | [vite.config.ts:26](../../vite.config.ts#L26) `include: ["tests/**/*.test.ts"]` |
| What is the app's name on disk / in Windows? | `name` in [Cargo.toml:2](../../src-tauri/Cargo.toml#L2) (`broll-canvas.exe`), `productName` in [tauri.conf.json:3](../../src-tauri/tauri.conf.json#L3) ("B-Roll Canvas"), `identifier` in [tauri.conf.json:5](../../src-tauri/tauri.conf.json#L5) (data folder) |

---

## 4. Step by step: what happens when… (the traces)

Before the traces, a quick "which command when" table, because the six npm scripts you type (plus one lifecycle script, `prepare`) are easy to mix up:

| You want to… | Run | Needs | Produces |
| --- | --- | --- | --- |
| Edit the UI quickly, see it in Chrome | `npm run dev` | Node | a server at `http://localhost:5173`; nothing on disk |
| Edit the UI and see it in the real desktop window (real file paths, dialogs) | `npm run tauri dev` | Node + Rust + MSVC + WebView2 | `src-tauri/target/debug/broll-canvas.exe` + a window; hot reload still works |
| Check types and make a production bundle (no desktop) | `npm run build` | Node | `dist/` (green since Phase 0; 4.5 keeps the story of the old failure) |
| Look at that production bundle in a browser | `npm run preview` | `dist/` from the previous row | a local server |
| Make the installer | `npm run tauri build` | everything above + WiX (downloaded by Tauri) | `src-tauri/target/release/broll-canvas.exe` + `…/release/bundle/msi/*.msi` (the frontend half is green since Phase 0; no release build has been made on this machine yet, see 4.6) |
| Run the unit tests | `npm run test` | Node | a pass/fail report |
| Run the gate every commit must pass (type check + tests) | `npm run check` | Node | a pass/fail report — the husky pre-commit hook runs exactly this |

### 4.1 Life of `npm install`

1. You type `npm install` in the project root (README says so at [README.md:14](../../README.md#L14)).
2. npm reads [package.json:15-38](../../package.json#L15): 11 runtime dependencies and 9 devDependencies.
3. npm reads [package-lock.json](../../package-lock.json) (`"lockfileVersion": 3`) and installs the **exact** versions recorded there — 187 packages in total (I counted the `node_modules/…` entries in the lock file), counting everything the direct ones pull in.
4. The packages land in `node_modules/`. Among them is `@tauri-apps/cli`, whose `bin` entry makes a `tauri` command available to npm scripts. On Windows it pulls an extra platform-specific package, `@tauri-apps/cli-win32-x64-msvc` (I checked `node_modules/@tauri-apps/`; that folder contains `api`, `cli`, `cli-win32-x64-msvc`, `plugin-dialog`, `plugin-fs`).
5. At the end npm runs the `prepare` lifecycle script, `husky` ([package.json:13](../../package.json#L13)), which installs the git hooks from `.husky/`. The one hook, `.husky/pre-commit`, is a single line: `npm run check`. (Added in Phase 0.)
6. Nothing is compiled yet. `npm install` never touches Rust.

Nothing here is undoable or saved in the app's sense; it is pure tooling.

### 4.2 Life of `npm run dev` (browser demo mode)

1. npm looks up `"dev": "vite"` at [package.json:7](../../package.json#L7) and runs the `vite` binary from `node_modules/.bin`.
2. Vite loads [vite.config.ts](../../vite.config.ts). It is TypeScript, so Vite first transpiles it with esbuild (no type check — see the gotcha in section 8).
3. The React plugin is registered at [vite.config.ts:7](../../vite.config.ts#L7). It teaches Vite to transform JSX and to do React Fast Refresh.
4. Vite starts a server on port **5173** with `strictPort: true` ([vite.config.ts:10-11](../../vite.config.ts#L10)). Strict means: if 5173 is busy, **fail loudly** instead of quietly picking 5174. The comment at [vite.config.ts:5](../../vite.config.ts#L5) says why: "`strictPort` matters for Tauri: tauri.conf.json points at 5173."
5. Vite starts a file watcher, but it is told to ignore `src-tauri/` twice over ([vite.config.ts:16-21](../../vite.config.ts#L16)). The comment at [vite.config.ts:12-15](../../vite.config.ts#L12) explains: "NEVER watch src-tauri: cargo locks DLLs in target/ mid-compile and the watcher crashes with EBUSY on Windows (killing the whole dev command). Both forms on purpose — the function matcher works even where glob ignores are flaky (chokidar v4 / Node 24 on Windows)." (`EBUSY` is the OS error "this file is busy/locked".)
6. `clearScreen: false` ([vite.config.ts:8](../../vite.config.ts#L8)) stops Vite from wiping the terminal, so cargo's messages stay visible when Tauri runs Vite for you (my reading; Tauri's own project template uses this same setting for that reason).
7. You open `http://localhost:5173` in Chrome ([README.md:25](../../README.md#L25)). Chrome requests `/`, Vite answers with [index.html](../../index.html).
8. From here see trace 4.3. In this mode `isTauri` is `false`, so dropped files become blob URLs and get a "session" badge ([README.md:28](../../README.md#L28)).

When you save a `.tsx` file, Vite sends only that module to the page over a WebSocket; React Fast Refresh swaps the component in place. This is HMR. Nothing is saved to disk by this step.

### 4.3 Life of a page load: `index.html` → `main.tsx` → `<BrollCanvasApp/>`

This is the same in Chrome and inside the Tauri window.

1. The browser engine parses [index.html](../../index.html). It sets an empty icon (`href="data:,"` at [index.html:5](../../index.html#L5), which stops the browser from asking the server for `/favicon.ico` — my reading of why it is there), pre-connects to Google Fonts and requests the Inter and Poppins font families ([index.html:6-11](../../index.html#L6)), sets the tab title "B-Roll Canvas" ([index.html:13](../../index.html#L13)), and creates the empty `<div id="root">` ([index.html:16](../../index.html#L16)).
2. The last line, `<script type="module" src="/src/main.tsx">` ([index.html:17](../../index.html#L17)), asks for a **TypeScript** file. A browser cannot run TSX. In dev, Vite intercepts the request and hands back transpiled JavaScript. In a production build, Vite has already rewritten this tag to point at `assets/index-<hash>.js`.
3. [main.tsx:6-9](../../src/main.tsx#L6) imports React's `StrictMode`, `createRoot` from `react-dom/client`, React Flow's stylesheet (`@xyflow/react/dist/style.css`), and the app's own `styles.css`. Vite turns CSS imports into `<style>` tags in dev and into one `assets/index-<hash>.css` file in build.
4. [main.tsx:11](../../src/main.tsx#L11) logs `[boot] main.tsx <ms>` — the time since the page started (`performance.now()`). This is the first line you see in the devtools console.
5. [main.tsx:12-13](../../src/main.tsx#L12) install two global listeners: any uncaught error and any unhandled promise rejection are logged with the tags `[global-error]` / `[global-rejection]`. Without these, a crash in a background job could be silent.
6. [main.tsx:14](../../src/main.tsx#L14) imports the one-and-only app component, `BrollCanvasApp`. Note this import comes **after** the listeners so that even a crash while loading the app is caught (my reading of the ordering; the file does not say so).
7. [main.tsx:16-20](../../src/main.tsx#L16): `createRoot(document.getElementById("root")!)` makes a React root on the div, and `.render(<StrictMode><BrollCanvasApp/></StrictMode>)` draws the app.
8. Inside `BrollCanvasApp` a `useEffect` boots the app once ([BrollCanvasApp.tsx:48-54](../../src/BrollCanvasApp.tsx#L48)). The guard `booted.current` exists because, as its comment says, "React StrictMode double-invokes effects in dev". From here on, chapter 04 owns the story (`initApp`, storage, stores).

Async: font loading and everything after `initApp()`. Saved: nothing yet. Undoable: nothing.

### 4.4 Life of `npm run tauri dev` (desktop dev mode)

```text
 you           npm            tauri CLI              Vite               cargo               WebView2 window
  │  tauri dev  │               │                     │                   │                      │
  ├────────────▶│ "tauri" script│                     │                   │                      │
  │             ├──────────────▶│ read tauri.conf.json│                   │                      │
  │             │               ├─ beforeDevCommand ─▶│ npm run dev       │                      │
  │             │               │   (npm run dev)     │ listen :5173      │                      │
  │             │               │◀── poll devUrl until it answers ─┘      │                      │
  │             │               ├─ cargo run (debug) ─────────────────────▶│ build.rs, compile    │
  │             │               │                     │                   ├─ start exe ─────────▶│ open window
  │             │               │                     │◀──── GET / ───────┼──────────────────────┤ load devUrl
  │             │               │                     │  index.html, JS   │                      │ run app
  │             │               │                     │◀── HMR websocket ─┼──────────────────────┤ live reload
```

1. `npm run tauri dev` → npm finds `"tauri": "tauri"` at [package.json:12](../../package.json#L12) and runs the Tauri CLI binary with the extra argument `dev`. (README: [README.md:15](../../README.md#L15).)
2. The CLI reads [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json). The `build` block ([tauri.conf.json:6-11](../../src-tauri/tauri.conf.json#L6)) is the contract:
   - `"beforeDevCommand": "npm run dev"` ([L7](../../src-tauri/tauri.conf.json#L7)) — what to start first;
   - `"devUrl": "http://localhost:5173"` ([L8](../../src-tauri/tauri.conf.json#L8)) — where the window should point in dev.
3. The CLI runs `npm run dev` → trace 4.2 happens → Vite listens on 5173.
4. The CLI polls `devUrl` until something answers on that port. This is why `strictPort` matters: if Vite had silently moved to 5174, the CLI would wait on an empty 5173 (Tauri's documented behaviour; the repo's comment at [vite.config.ts:5](../../vite.config.ts#L5) and the README's troubleshooting line at [README.md:209](../../README.md#L209) both point at it).
5. The CLI runs cargo in `src-tauri/` in **debug** mode. cargo first compiles and runs [build.rs](../../src-tauri/build.rs), whose only line calls `tauri_build::build()` ([build.rs:2](../../src-tauri/build.rs#L2)). That call reads `tauri.conf.json` and `capabilities/*.json`, checks them against Tauri's schema, writes the files under `src-tauri/gen/schemas/` (see 5.13), and on Windows writes a resource file with the icon and version info (I found the generated `resource.rc` under `src-tauri/target/debug/build/broll-canvas-*/out/`; it embeds `icons/icon.ico`, `FileVersion 0.1.0`, `ProductName "B-Roll Canvas"`, `CompanyName "tavio"`).
6. cargo then compiles [main.rs](../../src-tauri/src/main.rs) with the crates from [Cargo.toml](../../src-tauri/Cargo.toml). The first time this takes minutes (`Cargo.lock` lists 433 `[[package]]` entries — that is every crate for every platform Tauri supports; Windows compiles only the subset it needs); later runs are incremental. The result is `src-tauri/target/debug/broll-canvas.exe` (on this machine it exists: 14.7 MB, dated Aug 9).
7. cargo runs the exe. `main()` ([main.rs:13-20](../../src-tauri/src/main.rs#L13)) builds a Tauri app with the dialog and fs plugins, registers the single `env_var` command, and calls `.run(tauri::generate_context!())`. In dev, the generated context tells the window to load `devUrl` instead of embedded files.
8. A window opens: title "B-Roll Canvas", 1500×940, with OS drag-and-drop turned on ([tauri.conf.json:15-18](../../src-tauri/tauri.conf.json#L15)). WebView2 inside it requests `http://localhost:5173/` from Vite → trace 4.3 runs.
9. Before any page script runs, Tauri injects its JavaScript bridge into the page. The generated file `__global-api-script.js` in the build output lists what gets injected: Tauri's `bundle.global.js` plus the `api-iife.js` of the dialog and fs plugins. This is what creates `window.__TAURI_INTERNALS__`, so `isTauri` ([platform.ts:18-19](../../src/platform/platform.ts#L18)) is `true`.
10. Edit a `.tsx` file → Vite HMR updates the page inside the window, exactly as in Chrome. Edit `main.rs` → the Tauri CLI notices (it watches `src-tauri/` itself), recompiles, and relaunches the window. Vite deliberately does **not** watch `src-tauri/` (step 5 of trace 4.2).

**Why this command kept working while the type check was broken (before Phase 0).** Nothing in this trace runs `tsc`. `beforeDevCommand` is `npm run dev`, which is just `vite`, and Vite's esbuild transform *strips* the types from each file without *checking* them (define: "strip" = delete the type annotations so plain JavaScript is left). So the 7 type errors described in 4.5 never stopped `tauri dev`; the three broken files were not even loaded, because nothing imported them. You only met the errors when you ran `npm run build` or `npm run tauri build`. The lesson still applies to any future type error — which is why `npm run check` exists.

Where does the data go in this mode? WebView2 stores the page's IndexedDB under the app identifier. On this machine I found `%LOCALAPPDATA%\com.tavio.brollcanvas\EBWebView\Default\IndexedDB\http_localhost_5173.indexeddb.leveldb`. Note the origin in the name: `http_localhost_5173`. A release build serves the page from a different origin (see 4.6), so **dev-mode canvases and release-build canvases are two separate databases** (my reading, based on that folder name and Tauri's documented `tauri.localhost` origin for production on Windows).

### 4.5 Life of `npm run build` (frontend only)

1. npm runs `"build": "tsc --noEmit && vite build"` ([package.json:8](../../package.json#L8)). The `&&` means "run the second part only if the first succeeds".
2. `tsc --noEmit`: the TypeScript compiler reads [tsconfig.json](../../tsconfig.json), collects every file under `src/` and `tests/` ([tsconfig.json:16](../../tsconfig.json#L16)), and **type-checks** them. `noEmit` ([tsconfig.json:13](../../tsconfig.json#L13)) means it writes no `.js` files. If any type error exists, tsc exits non-zero and the build stops. So a type error in a *test* file also blocks the build — worth knowing.
3. `vite build`: Vite reads [index.html](../../index.html) as the entry, follows `/src/main.tsx` and every import, transpiles TSX with esbuild, bundles with Rollup, minifies, and writes `dist/`: an `index.html` whose script/link tags now point at `assets/index-<hash>.js` and `assets/index-<hash>.css`. The hashes change when content changes, so browsers never cache a stale file.
4. Type checking and bundling are separate on purpose: Vite's esbuild transform strips types without checking them (fast); `tsc` checks them without emitting (correct). Together they give both speed and safety.

**What happened before Phase 0 (I ran `npx tsc --noEmit` in the repo root on 2026-08-23; the files were deleted on 2026-08-28).** Step 2 failed. tsc printed 7 errors and exited with code 2 (a non-zero *exit code* is how a program tells the shell "I failed"; `&&` then refuses to run `vite build`). All 7 errors were the same kind — `TS2339: Property '…' does not exist on type '…'` — and all lived in three files that **nothing imported** (I grepped `src/` for `NodeEditor`, `SourceEditor` and `PlayerModal`: zero importers). They were leftovers that still reached for store fields that had been removed from `appStore.ts` / `docsStore.ts`:

| File (all three deleted in Phase 0) | Lines | Missing field it asked for | On which store type |
| --- | --- | --- | --- |
| `src/canvas/NodeEditor.tsx` | 24, 61, 85 | `nodeEditor`, `setNodeEditor` | `AppState` |
| `src/docs/SourceEditor.tsx` | 41, 60 | `sourceEditorOpen`, `setSourceEditorOpen` | `DocsState` |
| `src/preview/PlayerModal.tsx` | 25, 26 | `playerNodeId`, `openPlayer` | `AppState` |

Because tsc checks **every** file under `src/` ([tsconfig.json:16](../../tsconfig.json#L16)), not just the ones the app imports, dead files still counted. The result was: `npm run build` stopped before `vite build`, no `dist/` was written, and (next trace) `npm run tauri build` could not even start its Rust step. **Phase 0 took the small fix: it deleted the three files** (nothing used them), together with ten more unmounted leftovers — the full list is in the migration log of [chapter 17](17-kernel-and-plugins.md). After that, `npx tsc --noEmit` exits 0 (I re-ran `npm run check` on 2026-08-28: type check clean, 14 test files / 103 tests green, about 1.3 s).

On this machine `dist/` now exists: `index.html` plus `assets/index-<hash>.js`, `assets/index-<hash>.css` and three lazily loaded chunks (`canvasBuilder-*.js`, `openMediaEditor-*.js`, `galleryStore-*.js` — one per dynamic `import()` in the source). It was written by `npm run build` after Phase 0. It is generated output and git-ignored.

### 4.6 Life of `npm run tauri build` (the installer)

```text
 npm run tauri build
   │
   ├─▶ tauri CLI reads tauri.conf.json
   │     ├─ beforeBuildCommand: "npm run build"  ──▶ tsc --noEmit ──▶ vite build ──▶ dist/
   │     └─ frontendDist: "../dist"   (relative to src-tauri/)
   │
   ├─▶ cargo build --release   (in src-tauri/)
   │     ├─ build.rs → tauri_build::build()   (schemas, Windows resource: icon + version)
   │     ├─ main.rs: tauri::generate_context!()  ──▶ reads tauri.conf.json,
   │     │                                           EMBEDS every file of ../dist into the exe
   │     └─ output: src-tauri/target/release/broll-canvas.exe
   │
   └─▶ bundle step  (tauri.conf.json "bundle": targets ["msi"])
         └─ WiX toolset ──▶ src-tauri/target/release/bundle/msi/<ProductName>_<version>_x64_en-US.msi
```

1. `npm run tauri build` → Tauri CLI with argument `build` ([package.json:11](../../package.json#L11); README [README.md:16](../../README.md#L16)).
2. The CLI runs `"beforeBuildCommand": "npm run build"` ([tauri.conf.json:9](../../src-tauri/tauri.conf.json#L9)) → trace 4.5 → `dist/` exists. Until Phase 0 this is where the command stopped: `npm run build` failed at `tsc --noEmit` (7 errors in three dead files, listed in 4.5), the CLI saw the non-zero exit code and aborted. Since Phase 0 the frontend half is green; steps 3–8 below describe the Rust half, which has not yet been run on this machine (no `target/release/` exists — see step 7).
3. The CLI runs `cargo build --release` in `src-tauri/`. `build.rs` runs again. Then, while compiling `main.rs`, the macro `tauri::generate_context!()` ([main.rs:18](../../src-tauri/src/main.rs#L18)) reads `tauri.conf.json`, finds `"frontendDist": "../dist"` ([tauri.conf.json:10](../../src-tauri/tauri.conf.json#L10) — the path is relative to `src-tauri/`), and **compiles every file of `dist/` into the binary as data**. This is why the final exe needs no web server and no loose files: the page is inside the program.
4. `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` ([main.rs:4](../../src-tauri/src/main.rs#L4)) takes effect only now. In plain words: "when this is NOT a debug build, mark the exe as a Windows GUI program", so double-clicking it opens the window without a black console window behind it. Debug builds keep the console so you can see Rust-side messages.
5. Output: `src-tauri/target/release/broll-canvas.exe` (the name comes from `name = "broll-canvas"` at [Cargo.toml:2](../../src-tauri/Cargo.toml#L2)).
6. Because `"bundle": { "active": true, "targets": ["msi"] }` ([tauri.conf.json:29-33](../../src-tauri/tauri.conf.json#L29)), the CLI then builds an MSI installer using the WiX toolset. Tauri's CLI downloads WiX itself on first use (Tauri's documented behaviour; I could not confirm it from this repo because no release build has been made here). The icon list at [tauri.conf.json:32](../../src-tauri/tauri.conf.json#L32) (`icons/icon.ico`, `icons/icon.png`) is used for the exe and the installer. The product name "B-Roll Canvas" and version 0.1.0 ([tauri.conf.json:3-4](../../src-tauri/tauri.conf.json#L3)) name the installer.
7. Where it lands: `src-tauri/target/release/bundle/msi/`. On this machine `src-tauri/target/` contains only `debug/` and `flycheck0/` — **no `release/` folder exists**, so the MSI has never been produced here (or was deleted). The MSI file name follows Tauri's convention `B-Roll Canvas_0.1.0_x64_en-US.msi` (my reading of Tauri's naming rule, not verified on disk).
8. In the installed app the page is served from Tauri's internal origin (on Windows `http://tauri.localhost`), so its IndexedDB folder differs from dev mode (see the note at the end of 4.4). The MSI also installs the WebView2 runtime if the machine lacks it (Tauri's default `webviewInstallMode`, not overridden in this config — my reading).

### 4.7 Life of `npm run test`

1. `"test": "vitest run"` ([package.json:10](../../package.json#L10)). `run` means "run once and exit" (the default `vitest` would stay open and re-run on change).
2. vitest reads the **same** [vite.config.ts](../../vite.config.ts). The first line `/// <reference types="vitest/config" />` ([vite.config.ts:1](../../vite.config.ts#L1)) tells TypeScript that a `test` key is allowed in the config object.
3. The `test` block ([vite.config.ts:23-27](../../vite.config.ts#L23)):
   - `environment: "node"` — tests run in plain Node. There is no `window`, no `document`, no IndexedDB.
   - `globals: true` — `describe`, `it`, `expect` exist as globals. In practice **every test file still imports them from `"vitest"` explicitly** (I checked all 14 files), so this setting is belt-and-braces; the matching `"vitest/globals"` entry in [tsconfig.json:14](../../tsconfig.json#L14) keeps the types consistent.
   - `include: ["tests/**/*.test.ts"]` — only files under `tests/` ending in `.test.ts` are tests. There are 14 such files today, holding **103** `it(...)` cases in total (I counted; Phase 0 removed `imageGenFeature.test.ts`, whose 5 cases were verbatim duplicates of `genFeature.test.ts`, and added a `deleteProject` cascade test to `projects.test.ts`). README used to say "15 tests" — that was the number of *files*; the line now just says "vitest unit tests" ([README.md:195](../../README.md#L195)).
4. Tests that touch storage import `"fake-indexeddb/auto"` as their first import (5 files: `storage`, `flowEngine`, `genFeature`, `projects`, `videoGen`). That package installs a full in-memory IndexedDB onto the Node global, so the real `IdbStorage` class is tested unchanged ([tests/storage.test.ts:1-8](../../tests/storage.test.ts#L1)). The test file's own comment says why posters travel as `ArrayBuffer` records: "precisely so this works in any structured-clone environment".
5. vitest transpiles each test and the `src/` files it imports on the fly, runs them, and prints a pass/fail summary. Chapter 15 covers what each test file proves.
6. Like Vite, vitest **strips types, it does not check them**. So type errors (like the 7 from 4.5, before Phase 0) never affect the tests. I ran `npm run check` on 2026-08-28: type check clean, `Test Files 14 passed (14)`, `Tests 103 passed (103)`, about 1.3 seconds. "Tests pass" and "the build is green" are still two different facts in this repo — which is exactly why `check` runs both.

### 4.8 How the code knows which world it is in

1. Tauri injects `window.__TAURI_INTERNALS__` before page scripts run (trace 4.4 step 9). Chrome never has it.
2. [platform.ts:18-19](../../src/platform/platform.ts#L18) computes once, at module load: `export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;` The `typeof window` guard keeps the file importable under Node (tests).
3. Every place that needs a different behaviour per world branches on it:
   - `toMediaSrc(path, ephemeral)` ([platform.ts:22-25](../../src/platform/platform.ts#L22)): in browser mode returns the path unchanged (it is already a `blob:` URL); in desktop mode calls `convertFileSrc(path)` so the webview can load a real disk file through the asset protocol.
   - `pickMediaFiles()` ([platform.ts:39-67](../../src/platform/platform.ts#L39)): desktop → native multi-file dialog from `@tauri-apps/plugin-dialog`; browser → a hidden `<input type="file">`.
   - `listenForOsFileDrops()` ([platform.ts:77-121](../../src/platform/platform.ts#L77)): desktop → `getCurrentWebview().onDragDropEvent(...)` with real paths; browser → HTML5 `drop` events with blob URLs.
   - `docsStore.ts` only calls `invoke("env_var", …)` when `isTauri` ([docsStore.ts:304-310](../../src/docs/docsStore.ts#L304)); otherwise it shows a toast.
4. Eleven files import `isTauri`, `toMediaSrc`, `pickMediaFiles` or `listenForOsFileDrops` from `platform.ts` (list in section 6). One file, [galleryStore.ts:39](../../src/gallery/galleryStore.ts#L39), re-declares its **own private copy** of the same `isTauri` expression instead of importing it (a second copy, in `galleryMedia.ts`, went away in Phase 0). Same logic, one extra place to keep in sync.

---

## 5. File by file

### 5.1 [package.json](../../package.json)

**(a) Purpose.** The project's identity card for npm: its name, the short commands you can run, and the JavaScript libraries it needs.

**(b) Fields.**

| Line | Field | Meaning |
| --- | --- | --- |
| [L2](../../package.json#L2) | `"name": "broll-canvas"` | The npm package name. Only used locally. |
| [L3](../../package.json#L3) | `"private": true` | npm refuses to publish this to the public registry by accident. |
| [L4](../../package.json#L4) | `"version": "0.1.0"` | Matches `tauri.conf.json` and `Cargo.toml` (all three say 0.1.0 — keep them in step by hand; nothing syncs them). |
| [L5](../../package.json#L5) | `"type": "module"` | `.js` files (including Vite's handling of `vite.config.ts`) use `import`/`export`. |

**Scripts** ([L6-14](../../package.json#L6)):

| Script | Exact command | What it does | Who uses it |
| --- | --- | --- | --- |
| `npm run dev` | `vite` | Start the dev server on 5173 (trace 4.2). | You (browser demo); the Tauri CLI via `beforeDevCommand`. |
| `npm run build` | `tsc --noEmit && vite build` | Type-check everything, then bundle into `dist/` (trace 4.5). Green since Phase 0. | You; the Tauri CLI via `beforeBuildCommand`. |
| `npm run preview` | `vite preview` | Serve the already-built `dist/` folder on a local port so you can look at the production bundle in a browser. Not mentioned in README. It needs `dist/` to exist. | Manual use only; I found no other caller. |
| `npm run test` | `vitest run` | Run all tests once (trace 4.7). | You / CI. |
| `npm run check` | `tsc --noEmit && vitest run` | The gate: type-check everything, then run every test once. Added in Phase 0. | You, before every commit; the husky pre-commit hook (`.husky/pre-commit`) runs it automatically. |
| `npm run tauri` | `tauri` | Pass-through to the Tauri CLI; `npm run tauri dev` and `npm run tauri build` append the sub-command (traces 4.4, 4.6). | You. |
| (`prepare`) | `husky` | A lifecycle script npm runs by itself at the end of `npm install`; it installs the git hooks from `.husky/`. Never typed by hand. | npm. |

**Runtime dependencies** ([L15-27](../../package.json#L15)). "Installed" is the exact version pinned in `package-lock.json`.

| Package | Range → installed | What it is | Where the app uses it (grep of `src/`) |
| --- | --- | --- | --- |
| `@tauri-apps/api` | `^2.11.1` → 2.11.1 | Tauri's JavaScript side: `invoke` (IPC), `convertFileSrc` (asset protocol), `getCurrentWebview`. | [platform.ts:12-13](../../src/platform/platform.ts#L12) (`convertFileSrc`, `getCurrentWebview`), [docsStore.ts:8](../../src/docs/docsStore.ts#L8) (`invoke`). |
| `@tauri-apps/plugin-dialog` | `^2.7.1` → 2.7.2 | JS half of the native open/save file dialog plugin. | [platform.ts:14](../../src/platform/platform.ts#L14), [galleryStore.ts:12](../../src/gallery/galleryStore.ts#L12), [exporter.ts:13](../../src/library/exporter.ts#L13), [libraryFs.ts:13](../../src/library/libraryFs.ts#L13), [promptsStore.ts:9](../../src/prompts/promptsStore.ts#L9). (The only `save` dialog caller, the right panel, was removed in Phase 0.) |
| `@tauri-apps/plugin-fs` | `2.5.1` (exact) → 2.5.1 | JS half of the file-system plugin: `readDir`, `stat`, `readFile`, `writeFile`, `copyFile`, `open`+`SeekMode`… | [galleryStore.ts:11](../../src/gallery/galleryStore.ts#L11), [canvasBridge.ts:8](../../src/library/canvasBridge.ts#L8), [exporter.ts:12](../../src/library/exporter.ts#L12), [libraryFs.ts:12](../../src/library/libraryFs.ts#L12), [promptsStore.ts:10](../../src/prompts/promptsStore.ts#L10). Pinned exactly, and `Cargo.toml`'s `tauri-plugin-fs = "2"` resolved to the same 2.5.1 in `Cargo.lock` — the JS and Rust halves of a plugin must match. |
| `@xyflow/react` | `^12.11.2` → 12.11.2 | React Flow, the node-and-edge canvas library. | 28 files under `src/` (all of `src/canvas/**`, the gen feature files, stores, `types.ts`) plus [tests/batchOps.test.ts](../../tests/batchOps.test.ts). Its stylesheet is imported at [main.tsx:8](../../src/main.tsx#L8). Chapter 05. |
| `fflate` | `0.8.3` (exact) → 0.8.3 | Tiny zip/unzip library. A `.docx` is a zip of XML. | [docsStore.ts:7](../../src/docs/docsStore.ts#L7) (`unzipSync`, `strFromU8`). Chapter 12. |
| `gsap` | `3.13.0` (exact) → 3.13.0 | Animation ("tween") library — moves nodes and panels smoothly. | [genFeature.ts:23](../../src/gen/genFeature.ts#L23), [ContextMenu.tsx:6](../../src/canvas/ContextMenu.tsx#L6), [LibraryView.tsx:19](../../src/library/LibraryView.tsx#L19), [PromptPicker.tsx:8](../../src/prompts/PromptPicker.tsx#L8), [PromptsView.tsx:11](../../src/prompts/PromptsView.tsx#L11). |
| `idb` | `^8.0.3` → 8.0.3 | A thin promise-based wrapper over the browser's IndexedDB API. | [storage.ts:7](../../src/storage/storage.ts#L7), [docsStore.ts:6](../../src/docs/docsStore.ts#L6), [galleryStore.ts:10](../../src/gallery/galleryStore.ts#L10), [libraryStorage.ts:7](../../src/library/libraryStorage.ts#L7), [projectsStore.ts:7](../../src/projects/projectsStore.ts#L7), [promptsStore.ts:8](../../src/prompts/promptsStore.ts#L8). Chapter 04 and the tab chapters. |
| `lucide-react` | `^1.24.0` → 1.30.0 | Icon components (`<Trash2/>`, `<Play/>`…). | 24 `.tsx` files across `canvas/`, `docs/`, `library/`, `prompts/`, `terminal/`… |
| `react` | `^19.2.7` → 19.2.8 | The UI library. | 30 files import from `"react"`. |
| `react-dom` | `^19.2.7` → 19.2.8 | React's browser renderer. | Only [main.tsx:7](../../src/main.tsx#L7) (`createRoot`). |
| `zustand` | `^5.0.14` → 5.0.14 | Small state-store library (chapter 04 defines "store"). | 12 files. Nine import `create`/`createStore` from `"zustand"`: `appStore.ts`, `canvasStore.ts`, `docsStore.ts`, `galleryStore.ts`, `libraryStore.ts`, `projectsStore.ts`, `promptsStore.ts`, `terminalStore.ts`, `keymap.ts`. Three import only the `useShallow` helper from `"zustand/react/shallow"`: `stackInfo.ts`, `ImageGenNode.tsx`, `VideoGenNode.tsx`. |

**Dev dependencies** ([L28-38](../../package.json#L28)):

| Package | Range → installed | Role |
| --- | --- | --- |
| `@tauri-apps/cli` | `^2.11.4` → 2.11.4 | The `tauri` command (`dev`, `build`, `icon`, …). Ships a native binary per OS; Windows gets `@tauri-apps/cli-win32-x64-msvc`. |
| `@types/react`, `@types/react-dom` | `^19.2.17` → 19.2.18, `^19.2.3` → 19.2.4 | Type definitions so `tsc` understands React's API. Not shipped. |
| `@vitejs/plugin-react` | `^5.0.0` → 5.2.0 | Vite plugin: JSX transform + React Fast Refresh. Registered at [vite.config.ts:7](../../vite.config.ts#L7). |
| `fake-indexeddb` | `^6.2.5` → 6.2.5 | In-memory IndexedDB for tests (5 test files import `fake-indexeddb/auto`). Not imported anywhere in `src/`. |
| `husky` | `^9.1.7` → 9.1.7 | Git hooks manager. The `prepare` script installs its hooks; `.husky/pre-commit` runs `npm run check`. Added in Phase 0. |
| `typescript` | `~5.9.3` → 5.9.3 | The `tsc` compiler. The `~` keeps it on 5.9.x — a deliberate tighter pin than the others. |
| `vite` | `^7.0.0` → 7.3.6 | Dev server + bundler. |
| `vitest` | `^4.1.10` → 4.1.10 | Test runner that reuses the Vite config. |

Gotcha: three packages (`@tauri-apps/plugin-fs`, `fflate`, `gsap`) are pinned to exact versions while the rest use `^`. The repo does not say why; my reading is that these three had version-sensitive behaviour (plugin-fs must match the Rust crate; gsap and fflate APIs are imported by exact function name).

### 5.2 [package-lock.json](../../package-lock.json) (top level only)

**(a) Purpose.** The frozen list of exact versions and download checksums ("integrity" hashes) for every package, so every machine installs identical bits.

**(b) What is at the top.** `"lockfileVersion": 3` (npm 7+ format). The `packages[""]` entry repeats `package.json`'s dependency ranges. Below it, one entry per installed package (187 in total) with `version`, `resolved` (download URL), `integrity` (checksum) and `dev: true` for build-only packages.

**(c) Useful numbers I pulled from it** (so you do not have to open a 94 KB file): esbuild 0.28.2 and Rollup 4.62.4 are the engines under Vite 7.3.6; `@xyflow/system` 0.0.79 is React Flow's framework-free core.

**(d) Note.** On 23 Aug 2026 the `node_modules/` on this machine was slightly **behind** the lock file (`react`/`react-dom` 19.2.7 vs 19.2.8, `esbuild` 0.28.1 vs 0.28.2, `rollup` 4.62.2 vs 4.62.4, `lucide-react` 1.24.0 vs 1.30.0): the lock had been updated (Aug 9) after the last `npm install` (Jul 16). The `npm install` that added husky in Phase 0 brought them in line. It shows why the lock file, not `node_modules`, is the source of truth: run `npm install` after pulling a changed lock file.

### 5.3 [vite.config.ts](../../vite.config.ts)

**(a) Purpose.** Tell Vite (and vitest, which reads the same file) how to serve, watch, bundle and test the frontend.

**(b) Exports.** One default export, the object returned by `defineConfig({...})` ([L6](../../vite.config.ts#L6)). `defineConfig` is just a typed identity helper — it returns what you pass in, with editor autocomplete.

**(c) The lines.**

| Line | Setting | Plain meaning |
| --- | --- | --- |
| [L1](../../vite.config.ts#L1) | `/// <reference types="vitest/config" />` | Pull in vitest's types so the `test:` key below type-checks. |
| [L7](../../vite.config.ts#L7) | `plugins: [react()]` | Enable JSX transform + Fast Refresh. |
| [L8](../../vite.config.ts#L8) | `clearScreen: false` | Do not wipe the terminal on restart; keeps cargo output visible under `tauri dev`. |
| [L10](../../vite.config.ts#L10) | `server.port: 5173` | Listen on 5173 — the number `tauri.conf.json` expects. |
| [L11](../../vite.config.ts#L11) | `server.strictPort: true` | Fail instead of moving to another port. |
| [L16-21](../../vite.config.ts#L16) | `server.watch.ignored` | Two matchers that both mean "anything under `src-tauri/`": a glob string and a function that normalizes backslashes to slashes before checking. |
| [L23-27](../../vite.config.ts#L23) | `test` | vitest: Node environment, globals on, only `tests/**/*.test.ts`. |

The comment at [L12-15](../../vite.config.ts#L12) is the reason for the double ignore and is worth reading twice: cargo locks DLL files inside `src-tauri/target/` while compiling; if Vite's watcher tries to read one it gets `EBUSY` and **the whole dev command dies**. The function form exists because glob ignores were "flaky (chokidar v4 / Node 24 on Windows)" — and this machine does run Node v24.14.1, so the comment is current.

**(d) Gotchas.** This file is **not** type-checked by `npm run build`: `tsconfig.json` only includes `src` and `tests`. Vite transpiles it with esbuild and runs it; a type mistake here would only show up in your editor. Also, the Vite `build.outDir` is left at its default (`dist/`), which is exactly what `tauri.conf.json`'s `frontendDist: "../dist"` expects. Change one and you must change the other.

### 5.4 [tsconfig.json](../../tsconfig.json)

**(a) Purpose.** Tell the TypeScript compiler how strict to be, what JavaScript features and browser APIs to assume, and which folders to check.

**(b) Every option in plain words.**

| Line | Option | Plain meaning |
| --- | --- | --- |
| [L3](../../tsconfig.json#L3) | `"target": "ES2022"` | Assume the runtime understands JavaScript as of 2022 (class fields, `.at()`, top-level await…). Because nothing is emitted, this mostly decides which syntax and built-ins tsc accepts. The real output syntax is decided by Vite/esbuild at build time. |
| [L4](../../tsconfig.json#L4) | `"lib": ["ES2022", "DOM", "DOM.Iterable"]` | Which built-in type libraries exist: modern JS, the browser DOM (`window`, `document`, `HTMLVideoElement`, IndexedDB…), and iteration over DOM collections. Without `DOM`, `document.getElementById` would be a type error. |
| [L5](../../tsconfig.json#L5) | `"module": "ESNext"` | Source uses modern `import`/`export`. |
| [L6](../../tsconfig.json#L6) | `"moduleResolution": "bundler"` | Resolve imports the way a bundler (Vite) does: honour packages' `"exports"` maps, allow extension-less imports like `"./types"`. This is the right mode whenever Vite, not Node, loads the code. |
| [L7](../../tsconfig.json#L7) | `"jsx": "react-jsx"` | Turn `<Foo/>` into calls to `react/jsx-runtime` automatically, so files do not need `import React`. Look at [main.tsx:5](../../src/main.tsx#L5): it imports only `StrictMode`, not `React`. |
| [L8](../../tsconfig.json#L8) | `"strict": true` | Turn on every strict check at once: no implicit `any`, `null` must be handled, `this` must be typed, etc. |
| [L9](../../tsconfig.json#L9) | `"noUnusedLocals": true` | A declared-but-unused variable is an **error**. |
| [L10](../../tsconfig.json#L10) | `"noUnusedParameters": true` | A declared-but-unused function parameter is an error (prefix with `_` to allow). |
| [L11](../../tsconfig.json#L11) | `"noFallthroughCasesInSwitch": true` | A `case` that runs into the next one without `break`/`return` is an error. |
| [L12](../../tsconfig.json#L12) | `"skipLibCheck": true` | Do not type-check `.d.ts` files inside `node_modules` — faster and avoids third-party type conflicts. |
| [L13](../../tsconfig.json#L13) | `"noEmit": true` | Check only; write no output. Vite does the emitting. |
| [L14](../../tsconfig.json#L14) | `"types": ["vite/client", "vitest/globals"]` | Load only these ambient type packages: Vite's client types (shapes of `import.meta.env`, CSS/asset imports) and vitest's global `describe/it/expect`. I grepped: the app uses no `import.meta.env` anywhere, so `vite/client` matters here mainly for the CSS imports in `main.tsx`. |
| [L16](../../tsconfig.json#L16) | `"include": ["src", "tests"]` | Check these two folders. **Not** `vite.config.ts`, **not** `src-tauri/`. |

**(c) Gotcha.** Because `tests/` is included, a type error in a test breaks `npm run build` and therefore `npm run tauri build`. That is a feature (tests stay honest), but it surprises people.

### 5.5 [index.html](../../index.html)

**(a) Purpose.** The one HTML page. Vite uses it as the build entry; the browser/webview loads it first.

**(b) Lines.**

| Line | What | Why |
| --- | --- | --- |
| [L1-2](../../index.html#L1) | `<!doctype html>`, `lang="en"` | Standard. |
| [L4](../../index.html#L4) | `<meta charset="UTF-8">` | Text encoding. |
| [L5](../../index.html#L5) | `<link rel="icon" href="data:,">` | An empty inline icon so the browser does not request `/favicon.ico` (my reading; the file has no comment). The desktop window's icon comes from `src-tauri/icons/`, not from here. |
| [L6-11](../../index.html#L6) | Google Fonts preconnect + stylesheet for Inter (300–600) and Poppins (600–800) | The theme tokens `--font-ui` and `--font-head` in [styles.css:22-23](../../src/styles.css#L22) name these fonts first and fall back to `"Segoe UI", system-ui, sans-serif`. **This is a network request at every start**; offline, you get Segoe UI. |
| [L12](../../index.html#L12) | viewport meta | Standard. |
| [L13](../../index.html#L13) | `<title>B-Roll Canvas</title>` | Tab title in Chrome. The desktop window title comes from `tauri.conf.json` instead. |
| [L16](../../index.html#L16) | `<div id="root"></div>` | React's mount point. |
| [L17](../../index.html#L17) | `<script type="module" src="/src/main.tsx">` | The entry. `type="module"` is required for `import`. Vite rewrites this tag at build time. |

**(c) Gotcha.** There is a `public/` folder at the repo root (Vite copies its contents into `dist/` as-is), but it is **empty**. `index.html` references nothing from it.

### 5.6 [src/main.tsx](../../src/main.tsx)

**(a) Purpose.** The smallest possible boot file. Its own comment ([main.tsx:1-5](../../src/main.tsx#L1)): "Deliberately tiny: the whole app lives in `<BrollCanvasApp/>` so it can be mounted by tests (or a future host shell) with a different StorageAdapter." So a test — or, one day, a different host shell — can render `<BrollCanvasApp storage={…}/>` itself and never use this file.

**(b) Exports.** None. It runs for its side effects only.

**(c) Logic.** Covered step by step in trace 4.3: imports (styles first, so CSS is on the page before the first render), a boot timestamp log, two global error loggers, then `createRoot(...).render(<StrictMode><BrollCanvasApp/></StrictMode>)`.

**(d) Gotchas.** `StrictMode` makes React run effects twice in development. The app handles that in `BrollCanvasApp` with a `booted` ref ([BrollCanvasApp.tsx:48-51](../../src/BrollCanvasApp.tsx#L48)). If you ever write a new top-level effect that does I/O, copy that guard. The `!` after `getElementById("root")` tells TypeScript "trust me, it is not null" — true because `index.html` always has the div.

### 5.7 [.gitignore](../../.gitignore) (and [src-tauri/.gitignore](../../src-tauri/.gitignore))

**(a) Purpose.** Keep generated and machine-specific files out of version control.

| File / line | Pattern | Why it is ignored |
| --- | --- | --- |
| [.gitignore:1](../../.gitignore#L1) | `node_modules` | Hundreds of MB of downloaded packages; `npm install` recreates them from the lock file. |
| [.gitignore:2](../../.gitignore#L2) | `dist` | Output of `vite build`; fully reproducible. |
| [.gitignore:3](../../.gitignore#L3) | `src-tauri/target` | cargo's build folder (debug/release exes, every compiled crate, incremental caches — gigabytes). |
| [.gitignore:4](../../.gitignore#L4) | `*.local` | Any file ending in `.local` — the usual place for personal secrets/settings (e.g. `.env.local`). I found **no** such file in the repo today, so this is a precaution. |
| [.gitignore:5](../../.gitignore#L5) | `*.code-workspace` | VS Code workspace files are editor state, not source. Added in Phase 0 for `src-tauri/B Roll Software.code-workspace` (5.15). |
| [src-tauri/.gitignore:1](../../src-tauri/.gitignore#L1) | `target` | Same cargo folder, seen from inside `src-tauri/`. |
| [src-tauri/.gitignore:2](../../src-tauri/.gitignore#L2) | `gen` | `src-tauri/gen/schemas/` is written by `build.rs` (see 5.13). It is rewritten when the config/capabilities change — the copies here are dated Jul 11–12 while the last debug build was Aug 9, so unchanged content is left alone (my reading from the file dates). |

**(b) Gotcha.** This folder became a **git repository in Phase 0** (`git init -b main`, 28 Aug 2026; the baseline commit was taken before any code change). A husky pre-commit hook (`.husky/pre-commit`) runs `npm run check` on every commit, so a commit that breaks the type check or a test is refused. `Cargo.lock` and `package-lock.json` are *not* ignored — correct, they must be committed so builds are reproducible.

### 5.8 [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json)

**(a) Purpose.** The contract between the Tauri CLI, the Rust shell, and the frontend: what to run before dev/build, where the frontend lives, what the window looks like, what security rules apply, and how to package.

**(b) Every field.**

| Line | Field | Plain meaning |
| --- | --- | --- |
| [L2](../../src-tauri/tauri.conf.json#L2) | `"$schema"` | URL of the JSON schema for editor validation. Tauri 2 config format. |
| [L3](../../src-tauri/tauri.conf.json#L3) | `"productName": "B-Roll Canvas"` | Human name. Used in the MSI name and Windows file properties (seen in the generated `resource.rc`). |
| [L4](../../src-tauri/tauri.conf.json#L4) | `"version": "0.1.0"` | App version. Baked into the exe's version info and the MSI. |
| [L5](../../src-tauri/tauri.conf.json#L5) | `"identifier": "com.tavio.brollcanvas"` | Unique reverse-domain id. Names the app-data folder (`%LOCALAPPDATA%\com.tavio.brollcanvas\` on this machine) and the MSI upgrade identity. The `CompanyName "tavio"` in the resource file is derived from it. |
| [L7](../../src-tauri/tauri.conf.json#L7) | `build.beforeDevCommand: "npm run dev"` | Run before `tauri dev`. |
| [L8](../../src-tauri/tauri.conf.json#L8) | `build.devUrl: "http://localhost:5173"` | The window loads this URL in dev. Must match Vite's strict port. |
| [L9](../../src-tauri/tauri.conf.json#L9) | `build.beforeBuildCommand: "npm run build"` | Run before `tauri build`. |
| [L10](../../src-tauri/tauri.conf.json#L10) | `build.frontendDist: "../dist"` | Folder (relative to `src-tauri/`) whose files get embedded into the release exe. |
| [L15](../../src-tauri/tauri.conf.json#L15) | `app.windows[0].title` | Window title bar text. |
| [L16-17](../../src-tauri/tauri.conf.json#L16) | `width: 1500, height: 940` | Initial window size in logical pixels. |
| [L18](../../src-tauri/tauri.conf.json#L18) | `dragDropEnabled: true` | Let Tauri handle files dragged from Explorer and hand the page real **paths**. README's "Windows realities" #1 ([README.md:187](../../README.md#L187)) and [platform.ts:6-10](../../src/platform/platform.ts#L6) explain the cost: on Windows/WebView2 this same handler swallows HTML5 drag events inside the page, so internal drags use pointer events instead (`dockDrag.ts`, chapter 06/07). |
| — | (no `label`) | The window has no explicit label, so Tauri gives it the default label `"main"` — which is what `capabilities/default.json` refers to (Tauri's documented default; my reading). |
| [L22](../../src-tauri/tauri.conf.json#L22) | `security.csp: null` | No Content Security Policy. Simplest for loading `blob:`, `asset:` and Google Fonts URLs, at the cost of no script-origin protection. |
| [L23-26](../../src-tauri/tauri.conf.json#L23) | `security.assetProtocol: { enable: true, scope: ["**"] }` | Turn on the asset protocol and allow **any** path. This is what makes `convertFileSrc(anyPath)` work for videos anywhere on disk. The Rust side must also enable the feature — see `protocol-asset` in 5.9. |
| [L30](../../src-tauri/tauri.conf.json#L30) | `bundle.active: true` | Produce an installer after `cargo build --release`. |
| [L31](../../src-tauri/tauri.conf.json#L31) | `bundle.targets: ["msi"]` | Only an MSI (WiX). No NSIS `.exe` installer, no portable zip. |
| [L32](../../src-tauri/tauri.conf.json#L32) | `bundle.icon` | `icons/icon.ico` (Windows exe/installer), `icons/icon.png`. The `icons/` folder also holds `32x32.png`, `128x128.png`, `128x128@2x.png`, which Tauri uses for other platforms/sizes. |

**(c) Gotchas.** Three values must agree across three files: port 5173 (`vite.config.ts` ↔ `devUrl`), `dist` (Vite default ↔ `frontendDist`), and version 0.1.0 (`package.json` ↔ `tauri.conf.json` ↔ `Cargo.toml`). Nothing enforces this; you do it by hand.

### 5.9 [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml) (and `Cargo.lock`)

**(a) Purpose.** The Rust crate's manifest: name, version, and which crates it needs.

**(b) Fields.**

| Line | Field | Plain meaning |
| --- | --- | --- |
| [L2](../../src-tauri/Cargo.toml#L2) | `name = "broll-canvas"` | The exe is named `broll-canvas.exe`. |
| [L3](../../src-tauri/Cargo.toml#L3) | `version = "0.1.0"` | Third copy of the version. |
| [L4](../../src-tauri/Cargo.toml#L4) | `description` | Free text. |
| [L5](../../src-tauri/Cargo.toml#L5) | `edition = "2021"` | Which Rust language edition the code is written in. |
| [L8](../../src-tauri/Cargo.toml#L8) | `[build-dependencies] tauri-build = "2"` | Used only by `build.rs`. Resolved to 2.6.3 in `Cargo.lock`. |
| [L11-12](../../src-tauri/Cargo.toml#L11) | `tauri = { version = "2", features = ["protocol-asset"] }` | The framework (2.11.5 locked). The comment says: "`protocol-asset` powers convertFileSrc so the webview can play local files." Without this feature flag, the `assetProtocol` setting in `tauri.conf.json` would do nothing. |
| [L13](../../src-tauri/Cargo.toml#L13) | `tauri-plugin-dialog = "2"` | Rust half of the dialog plugin (2.7.1 locked). |
| [L14](../../src-tauri/Cargo.toml#L14) | `tauri-plugin-fs = "2"` | Rust half of the fs plugin (2.5.1 locked — equals the exact npm pin). |
| [L15-16](../../src-tauri/Cargo.toml#L15) | `serde`, `serde_json` | Rust's standard (de)serialization crates (1.0.228 / 1.0.150 locked). Tauri commands need them to move arguments/results across IPC. In this crate the only command takes a `String` and returns `Option<String>`, so they are needed only indirectly — I found no direct `serde` use in `main.rs`. |

**(c) Transitive crates worth knowing** (from `Cargo.lock`, 111 KB, committed): `tauri-runtime-wry` 2.11.4 → `wry` 0.55.1 (the webview wrapper) → `webview2-com` 0.38.2 (the WebView2 COM bindings) and `tao` 0.35.3 (the window/event-loop wrapper). These four are the whole "window + browser engine" stack under Tauri on Windows.

### 5.10 [src-tauri/build.rs](../../src-tauri/build.rs)

**(a) Purpose.** The pre-build step cargo runs before compiling `main.rs`.

**(b) Code.** Three lines: `fn main() { tauri_build::build() }` ([build.rs:1-3](../../src-tauri/build.rs#L1)).

**(c) What `tauri_build::build()` actually produces** (verified by listing `src-tauri/target/debug/build/broll-canvas-*/out/`):
- `capabilities.json` and `acl-manifests.json` — the merged permission tables (copies also land in `src-tauri/gen/schemas/`).
- `desktop-schema.json` / `windows-schema.json` — the JSON schema that editors use to validate `capabilities/*.json`.
- `resource.rc` + `resource.lib` — Windows version info (FileVersion 0.1.0, ProductName "B-Roll Canvas", CompanyName "tavio"), the icon (`icons/icon.ico`), and an application manifest that requests Common Controls v6. This is how the exe gets its icon and "Details" tab.
- `__global-api-script.js` — a list of JS files to inject into every page: Tauri's `bundle.global.js` and the `api-iife.js` of each plugin. This is the mechanism behind `__TAURI_INTERNALS__`.
- `app-manifest/` — internal permission bookkeeping.

**(d) Gotcha.** If `tauri.conf.json` or a capability file is invalid, the error appears **here**, at cargo build time, not when the app runs.

### 5.11 [src-tauri/src/main.rs](../../src-tauri/src/main.rs)

**(a) Purpose.** The entire Rust program: open the window, mount two plugins, expose one command.

**(b) Items.**

| Line | Item | What it does | Who calls it |
| --- | --- | --- | --- |
| [L1-3](../../src-tauri/src/main.rs#L1) | header comment | "the Rust side is deliberately minimal. Everything (probing, thumbnails, storage) happens in the webview; Rust only provides the window, the asset protocol for local file playback, and the file-open dialog." | — |
| [L4](../../src-tauri/src/main.rs#L4) | `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` | Release builds are GUI programs (no console window). | the compiler |
| [L8-11](../../src-tauri/src/main.rs#L8) | `#[tauri::command] fn env_var(name: String) -> Option<String>` | Reads an environment variable; `None` if unset. Comment: "the Documents tab uses OPENROUTER_API_KEY for optional AI script structuring". | [docsStore.ts:306](../../src/docs/docsStore.ts#L306) via `invoke("env_var", { name: "OPENROUTER_API_KEY" })` — the **only** `invoke` in the whole frontend. |
| [L13-20](../../src-tauri/src/main.rs#L13) | `fn main()` | `tauri::Builder::default()` → `.plugin(tauri_plugin_dialog::init())` → `.plugin(tauri_plugin_fs::init())` → `.invoke_handler(tauri::generate_handler![env_var])` → `.run(tauri::generate_context!())` → `.expect("error while running B-Roll Canvas")`. | the OS, when the exe starts |

**(c) Logic.** `generate_handler![env_var]` builds the IPC dispatch table: when the page calls `invoke("env_var", …)`, Tauri routes it to this function. `generate_context!()` is the compile-time macro that bakes in `tauri.conf.json` and (in release) the `dist/` files. `.run(...)` starts the event loop and never returns until the window closes; `.expect(...)` turns a start-up failure into a crash with that message.

**(d) Gotchas.** There is no `lib.rs`, no `tauri::command` besides `env_var`, no Rust logic for media. Note the asymmetry with the README's line "read via a tiny Rust command" ([README.md:127](../../README.md#L127)) — that is accurate. And the key is read from the **process environment of the exe**, so you must set `OPENROUTER_API_KEY` before launching (system env vars, or the terminal you run `npm run tauri dev` from).

### 5.12 [src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json)

**(a) Purpose.** Tauri 2's allow-list for the `main` window. Any plugin command not listed here is refused at run time even though the plugin is mounted.

**(b) Fields.**

| Line | Entry | Grants |
| --- | --- | --- |
| [L2-3](../../src-tauri/capabilities/default.json#L2) | `identifier: "default"`, description | Name of this capability set. |
| [L4-6](../../src-tauri/capabilities/default.json#L4) | `windows: ["main"]` | Applies to the window labelled `main` (the default label of the one window in `tauri.conf.json`). |
| [L8](../../src-tauri/capabilities/default.json#L8) | `core:default` | Tauri's basic commands (events, window, webview, path, app, image, resources, menu, tray — per `acl-manifests.json`). |
| [L9](../../src-tauri/capabilities/default.json#L9) | `dialog:default` | Open/save/message dialogs — used by `pickMediaFiles` and the Library/Prompts pickers (and by the retired Gallery's folder picker in `galleryStore.ts`, which has no UI caller since Phase 0). |
| [L10](../../src-tauri/capabilities/default.json#L10) | `fs:default` | The fs plugin's default (safe) set. |
| [L11-18](../../src-tauri/capabilities/default.json#L11) | `fs:allow-read-dir` on path `**` | List any directory — Library scans ([libraryFs.ts:12](../../src/library/libraryFs.ts#L12)); `galleryStore.rescan` (no UI caller since Phase 0). |
| [L19-26](../../src-tauri/capabilities/default.json#L19) | `fs:allow-stat` on `**` | File size/mtime — fingerprinting, `canvasBridge.ts`. |
| [L27-34](../../src-tauri/capabilities/default.json#L27) | `fs:allow-exists` on `**` | Does a file exist — sidecar checks. |
| [L35-42](../../src-tauri/capabilities/default.json#L35) | `fs:allow-open` on `**` | Open a file handle (for `SeekMode` head/tail reads in `libraryFs.ts`). |
| [L43-50](../../src-tauri/capabilities/default.json#L43) | `fs:allow-read-text-file` on `**` | Read `.broll-library.json` sidecars (the only caller is `readTextFile` at [libraryFs.ts:186](../../src/library/libraryFs.ts#L186); script uploads in the Documents tab go through a browser `<input type="file">` at [docsStore.ts:228-230](../../src/docs/docsStore.ts#L228), not this permission). |
| [L51-58](../../src-tauri/capabilities/default.json#L51) | `fs:allow-write-text-file` on `**` | Write those sidecars. |
| [L59](../../src-tauri/capabilities/default.json#L59) | `fs:allow-read` | Read bytes from an open handle. |
| [L60](../../src-tauri/capabilities/default.json#L60) | `fs:allow-seek` | Seek inside an open handle (tail fingerprint). |
| [L61-68](../../src-tauri/capabilities/default.json#L61) | `fs:allow-write-file` on `**` | Write binary files — Library export (`exporter.ts`). The right panel's "save as" was its other caller until Phase 0 removed that panel. |
| [L69-76](../../src-tauri/capabilities/default.json#L69) | `fs:allow-copy-file` on `**` | Byte-copy untouched clips on export. |
| [L77-84](../../src-tauri/capabilities/default.json#L77) | `fs:allow-mkdir` on `**` | Create folders. Granted, but **this looks unused — I grepped `src/` for `mkdir` and found no caller**. |
| [L85-92](../../src-tauri/capabilities/default.json#L85) | `fs:allow-read-file` on `**` | Read whole binary files — prompts import (`readFile` in `promptsStore.ts`). |

**(c) Design note.** Every path scope is `"**"` (everything). That is the widest possible setting; it matches the app's job (the user points it at any b-roll folder on any drive). `env_var` is a *local* command (defined in this crate), and local commands are allowed by default for the app's own windows, which is why it needs no entry here (Tauri's documented rule; my reading — nothing in the repo states it).

### 5.13 `src-tauri/gen/schemas/` (generated, git-ignored)

Four files, all written by `tauri_build::build()` and ignored by [src-tauri/.gitignore:2](../../src-tauri/.gitignore#L2):

| File | Size | What it is |
| --- | --- | --- |
| `capabilities.json` | 810 B | The merged, minified content of `capabilities/default.json` with `"local": true` added. |
| `acl-manifests.json` | 137 KB | Every permission every mounted plugin *could* offer (core, dialog, fs…) with descriptions — the menu the capability file picks from. |
| `desktop-schema.json` | 397 KB | JSON schema describing a valid capability file for desktop. Editors with schema support use it for autocomplete. |
| `windows-schema.json` | 397 KB | Byte-identical to `desktop-schema.json` on this machine (I compared them). Tauri writes one per target platform. |

You never edit these. If they look stale, run any `cargo build`/`tauri dev` and they regenerate. A sibling `src-tauri/target/debug/build/broll-canvas-*/out/` folder holds the same `capabilities.json` and `acl-manifests.json` next to the Windows resource file.

### 5.14 [README.md](../../README.md) — "Run it", "Scripts", "Troubleshooting"

**(a) Purpose.** The human quick-start.

**(b) What it says, checked against the code.**

| Lines | Claim | Verdict |
| --- | --- | --- |
| [L9-17](../../README.md#L9) | Desktop: `npm install`, `npm run tauri dev`, `npm run tauri build` → `.msi`. "You need the Tauri toolchain (Rust via rustup, Node, the WebView2 runtime, MSVC build tools)." | Matches `package.json` and `tauri.conf.json` (`targets: ["msi"]`). The toolchain sentence is the only place prerequisites are named (Phase 0 rewrote it; it used to point at another project's toolchain). |
| [L21-28](../../README.md#L21) | Browser demo: `npm run dev` then `http://localhost:5173` in Chrome; dropped files are session-only. | Matches `vite.config.ts` port and `platform.ts` blob-URL branch. |
| [L192-198](../../README.md#L192) | Scripts: `dev`, `build` ("typecheck + production bundle (also used by tauri build)"), `test` ("vitest unit tests"), `check` ("typecheck + tests — the gate every commit must pass"), `tauri` pass-through. | All correct (Phase 0 replaced the old, stale "15 tests: history, storage, keymap, grid, format" line — there are 14 test *files* and 103 cases). `preview` and the `prepare` lifecycle script are not listed. |
| [L208](../../README.md#L208) | Rust/toolchain complaints → `rustup update`. | Reasonable; the machine's toolchain is `stable-x86_64-pc-windows-msvc`, rustc 1.96.1. |
| [L209](../../README.md#L209) | Port 5173 busy → close the other server; "the port is strict on purpose so Tauri finds it." | Matches [vite.config.ts:11](../../vite.config.ts#L11). |
| [L210](../../README.md#L210) | Red error card → hover for reason. | Runtime behaviour; chapter 08. |

### 5.15 Other things inside `src-tauri/` (not in the list, but you will see them)

- `icons/` — `icon.ico`, `icon.png`, `32x32.png`, `128x128.png`, `128x128@2x.png`. Referenced by `tauri.conf.json` and embedded by `build.rs`.
- `Cargo.lock` — exact Rust versions; committed (not ignored).
- `target/` — cargo output. Today: `debug/` (with `broll-canvas.exe`, `deps/`, `build/`, `incremental/`), `flycheck0/` (rust-analyzer's separate check folder), `.rustc_info.json` (records rustc 1.96.1 and the MSVC target), `CACHEDIR.TAG` (tells backup tools to skip it).
- `B Roll Software.code-workspace` — a VS Code workspace file whose only folder entry is `"../.."`, i.e. the repo root. Harmless, oddly placed; nothing in the build reads it, and it is git-ignored since Phase 0 (`*.code-workspace`).

---

## 6. How this part talks to the rest of the app

The build/run layer does not read or write app stores. Its contracts are files, ports, globals and one IPC command.

| This part → other part | Via what | Owned by |
| --- | --- | --- |
| Tauri CLI → Vite | `beforeDevCommand` / `devUrl` / `beforeBuildCommand` / `frontendDist` in [tauri.conf.json:6-11](../../src-tauri/tauri.conf.json#L6); port 5173 in [vite.config.ts:10-11](../../vite.config.ts#L10); `dist/` default out dir | this chapter |
| Rust shell → page | injected `window.__TAURI_INTERNALS__` (from `build.rs`'s `__global-api-script.js` list) | Tauri; read by [platform.ts:18-19](../../src/platform/platform.ts#L18) — chapter 03 |
| page → Rust | `invoke("env_var", { name })` at [docsStore.ts:306](../../src/docs/docsStore.ts#L306) ↔ `fn env_var` at [main.rs:8-11](../../src-tauri/src/main.rs#L8) | chapter 12 (caller), chapter 03 (shell) |
| page → disk files | `convertFileSrc` (asset protocol), enabled by `protocol-asset` ([Cargo.toml:12](../../src-tauri/Cargo.toml#L12)) + `assetProtocol.scope` ([tauri.conf.json:23-26](../../src-tauri/tauri.conf.json#L23)); used in [platform.ts:24](../../src/platform/platform.ts#L24) | chapters 03, 08 |
| page → dialogs / fs | `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-fs`, gated by [capabilities/default.json](../../src-tauri/capabilities/default.json); callers: `platform.ts`, `galleryStore.ts`, `canvasBridge.ts`, `exporter.ts`, `libraryFs.ts`, `promptsStore.ts` | chapter 03 (plumbing), 11/13 (features) |
| `platform.ts` → features | `isTauri` (imported by `docsStore.ts`, `canvasBridge.ts`, `exporter.ts`, `libraryFs.ts`, `libraryStore.ts`, `LibraryView.tsx`, `promptsStore.ts`), `toMediaSrc` (`AssetNode.tsx`, `canvasBridge.ts`, `libraryFs.ts`, `controller.ts`), `pickMediaFiles` (`genFeature.ts`, `controller.ts`), `listenForOsFileDrops` ([FlowCanvas.tsx:27](../../src/canvas/FlowCanvas.tsx#L27)), `filterMedia` ([controller.ts:19](../../src/state/controller.ts#L19)) | chapter 03 owns `platform.ts` in depth |
| `main.tsx` → app | renders `<BrollCanvasApp/>` ([main.tsx:16-20](../../src/main.tsx#L16)); the component boots `initApp()` ([BrollCanvasApp.tsx:53](../../src/BrollCanvasApp.tsx#L53)) | chapter 04 (`controller.initApp`), chapter 01 |
| tests → src | `vitest` config in [vite.config.ts:23-27](../../vite.config.ts#L23) + `fake-indexeddb/auto` | chapter 15 |
| env → page | `OPENROUTER_API_KEY` read from the exe's environment | chapter 12 |

Events/listeners this layer installs: the two `window` listeners in [main.tsx:12-13](../../src/main.tsx#L12) (`error`, `unhandledrejection`). They only log.

---

## 7. System design view

### 7.1 Patterns and why they are here

**Two-process, thin-shell architecture.** One Rust process owns the window and OS access; one web page owns all logic. Evidence: [main.rs:1-3](../../src-tauri/src/main.rs#L1) ("the Rust side is deliberately minimal… Everything… happens in the webview") and the fact that the whole frontend makes exactly **one** `invoke` call. Why: the frontend is meant to be portable — one mountable component with a swappable storage seam, so tests or a future host shell can mount it with a different backend ([main.tsx:1-5](../../src/main.tsx#L1), [storage.ts:1-6](../../src/storage/storage.ts#L1)). Logic that lives in Rust would not move with a React component; logic in the page does. (The README now frames the next step as a kernel + plugin platform — [README.md:3](../../README.md#L3) and [chapter 17](17-kernel-and-plugins.md).) Trade-off: heavy work (video probing, thumbnails) runs in the browser engine, which is slower than native and limited by WebView2's codecs ([README.md:188](../../README.md#L188)).

**Build-time embedding (single-file deploy).** `generate_context!()` bakes `dist/` into the exe. Why: the installed app needs no web server, no loose files, and cannot drift from its frontend. Trade-off: every frontend change needs a full release rebuild; and `dist/` must exist *before* cargo runs, which is exactly what `beforeBuildCommand` guarantees.

**Config as a contract across tools.** The port number, the `dist` folder and the version are agreed by convention between `vite.config.ts`, `tauri.conf.json`, `package.json` and `Cargo.toml`. Why: three independent tools (Vite, Tauri CLI, cargo) cannot read each other's config. The code defends the fragile part with `strictPort` and a comment ([vite.config.ts:5](../../vite.config.ts#L5)). What breaks if you ignore it: Vite drifts to 5174, the Tauri window loads an empty 5173 forever.

**Check-only compiler + type-stripping bundler.** `tsc --noEmit` for correctness, esbuild for speed ([package.json:8](../../package.json#L8)). Why (my reading, standard Vite practice): esbuild cannot type-check, and tsc is too slow to run on every save. Trade-off: types are only enforced on `npm run build` and in the editor, never by the dev server — a type error will not stop `npm run dev`. The repo was a live example of that trade-off until Phase 0: three dead files carried 7 type errors, `npm run tauri dev` and all the tests ran fine, and only `npm run build` / `npm run tauri build` failed (4.5). `npm run check` and the pre-commit hook now close that gap.

**Platform adapter / seam.** `platform.ts` wraps every "am I in Tauri?" decision behind four functions so the rest of the app is platform-blind ([platform.ts:1-4](../../src/platform/platform.ts#L1): "Everything else calls these four helpers, so the app also runs as a plain browser demo"). This is the adapter pattern: one file translates between the app's needs (give me files, give me a playable URL) and the current host (Tauri or Chrome). Trade-off and drift: the promise "the ONLY file that talks to Tauri" no longer holds — 7 files import `@tauri-apps/*` and one re-declares `isTauri` (section 8). Chapter 03 goes deeper.

**Allow-list security (capabilities).** Tauri 2 refuses every plugin command unless a capability names it. Evidence: [capabilities/default.json](../../src-tauri/capabilities/default.json) enumerates thirteen fs permissions. Why: a webview that can read arbitrary disk must be explicitly trusted per command. Trade-off: the app grants `"**"` everywhere and sets `csp: null`, so the allow-list is wide; what it still protects is the *kind* of operation (e.g. no `fs:allow-remove` is granted, so the page cannot delete files through the plugin — I checked, there is no remove/rename entry).

**Generated artefacts kept out of source.** `node_modules`, `dist`, `src-tauri/target`, `src-tauri/gen` are ignored; the two lock files are kept. This is the reproducible-build rule: commit inputs and pins, never outputs.

### 7.2 Toolchain prerequisites

| Tool | Stated where | What I found on this machine |
| --- | --- | --- |
| Node.js + npm | README: "Rust, Node, WebView2" ([README.md:11](../../README.md#L11)) | Node v24.14.1, npm 11.11.0. The Vite comment mentions "Node 24 on Windows" ([vite.config.ts:15](../../vite.config.ts#L15)). |
| Rust (rustup, cargo, rustc) | README ([README.md:11](../../README.md#L11), [L208](../../README.md#L208) "`rustup update`") | rustup 1.29.0, cargo/rustc 1.96.1, toolchain `stable-x86_64-pc-windows-msvc` (from `target/.rustc_info.json`). |
| MSVC build tools (Visual Studio C++ Build Tools / Windows SDK) | Stated since Phase 0 ([README.md:11](../../README.md#L11): "MSVC build tools"). Why they are needed: the `-msvc` toolchain needs Microsoft's linker, and `build.rs` compiles a Windows resource file, which needs the SDK's `rc.exe`/equivalent. | Present (the debug exe built successfully on Aug 9). |
| WebView2 runtime | README ([README.md:11](../../README.md#L11)) | Present (Windows 10 with Edge ships it; `%LOCALAPPDATA%\com.tavio.brollcanvas\EBWebView` exists). |
| WiX toolset (for the MSI) | **Not stated** — my reading: Tauri's CLI downloads it on first `tauri build`. | Not verified; no release build exists here. |
| Internet access at first run | Not stated | Needed once for `npm install`, `cargo` crate downloads, and on every start for Google Fonts (falls back to Segoe UI offline). |

### 7.3 How you would extend it

- **Add a Rust command** (e.g. read a second env var): write `#[tauri::command] fn …` in `main.rs`, add it inside `generate_handler![env_var, …]` ([main.rs:17](../../src-tauri/src/main.rs#L17)), call it with `invoke("…")` from TypeScript behind an `isTauri` check. No capability entry needed for local commands (my reading, see 5.12).
- **Add a Tauri plugin** (e.g. clipboard): four places — `Cargo.toml` dependency, `.plugin(…::init())` in `main.rs`, the matching `@tauri-apps/plugin-*` npm package in `package.json`, and its permissions in `capabilities/default.json`. Keep the npm and crate versions aligned (see how `plugin-fs` is pinned to 2.5.1 on both sides).
- **Add a frontend dependency**: `npm install x`, import it. Nothing else; Vite bundles it. Check it works under `environment: "node"` if a test imports it.
- **Change the dev port**: change [vite.config.ts:10](../../vite.config.ts#L10) **and** [tauri.conf.json:8](../../src-tauri/tauri.conf.json#L8).
- **Change the window size/title**: [tauri.conf.json:15-17](../../src-tauri/tauri.conf.json#L15). In dev, Tauri relaunches the window automatically.
- **Add a test**: create `tests/<name>.test.ts`; it is picked up by the `include` pattern. If it touches storage, make `import "fake-indexeddb/auto";` the **first** line, before any `src/` import.
- **Ship a new version**: run `npm run check` (green since Phase 0), bump the version in all three files (`package.json`, `tauri.conf.json`, `Cargo.toml`), run `npm run tauri build`, collect the MSI from `src-tauri/target/release/bundle/msi/`.

---

## 8. Things that trip people up

**Read this one first — the release build was broken until Phase 0 (2026-08-28).** `npx tsc --noEmit` failed with 7 `TS2339` errors in three files nothing imported: `src/canvas/NodeEditor.tsx` (`nodeEditor`, `setNodeEditor` missing on `AppState`), `src/docs/SourceEditor.tsx` (`sourceEditorOpen`, `setSourceEditorOpen` missing on `DocsState`), `src/preview/PlayerModal.tsx` (`playerNodeId`, `openPlayer` missing on `AppState`). Because `npm run build` is `tsc --noEmit && vite build`, it stopped at the first half; because `npm run tauri build` starts with `npm run build`, it stopped too. `npm run dev`, `npm run tauri dev` and `npm run test` all still worked, because Vite and vitest strip types without checking them. **Phase 0 deleted the three files** (zero importers); `npx tsc --noEmit` exits 0, `npm run build` writes `dist/`, and `npm run check` guards every commit through the pre-commit hook. The old error table is kept in 4.5 as a worked example.

1. **"Only `platform.ts` touches Tauri" is no longer true.** `platform.ts`'s header ([platform.ts:2](../../src/platform/platform.ts#L2)) says so, but 7 files import `@tauri-apps/*` today (`docsStore.ts`, `galleryStore.ts`, `canvasBridge.ts`, `exporter.ts`, `libraryFs.ts`, `platform.ts`, `promptsStore.ts`), and [galleryStore.ts:39](../../src/gallery/galleryStore.ts#L39) keeps a private copy of `isTauri`. Stale comment; the design intent still stands. (Before Phase 0 it was nine files; `galleryMedia.ts` and `RightPanel.tsx` are gone.)
2. **Test counts drift.** README used to say "15 tests" (that was the number of *files*); the line now just says "vitest unit tests". Today: 14 files / 103 cases. If you quote a number, re-count.
3. **Port 5173 is sacred.** If another Vite project is running, `npm run dev` fails on purpose; `npm run tauri dev` would otherwise hang on a blank window. Close the other server ([README.md:209](../../README.md#L209)).
4. **Two IndexedDB homes.** Dev-mode data lives under the `http://localhost:5173` origin (folder name seen on disk: `http_localhost_5173.indexeddb.leveldb`); an installed release build uses a different origin, so its canvases start empty. Chrome's demo mode is a third, separate database. None of these sync.
5. **`src-tauri/` must never be watched by Vite.** The EBUSY crash described at [vite.config.ts:12-15](../../vite.config.ts#L12) kills the whole dev command. If you restructure folders, keep both ignore matchers.
6. **Type errors in tests block the desktop build**, because `tsconfig.json` includes `tests/` and `tauri build` runs `npm run build` first.
7. **`vite.config.ts` itself is not type-checked** by `npm run build`; only your editor will complain.
8. **The Rust `OPENROUTER_API_KEY` is read from the exe's own environment.** Setting it in a `.env` file does nothing; set it in the terminal that launches `npm run tauri dev`, or as a system variable before double-clicking the installed app.
9. **Google Fonts are fetched at every start** ([index.html:6-11](../../index.html#L6)). Offline, the look changes slightly (Segoe UI fallback). This is also an outbound network request an installed desktop app makes.
10. **`csp: null` and `assetProtocol.scope: ["**"]`** are the most permissive settings. Fine for a personal tool; worth tightening before wide distribution.
11. **Three copies of the version string** (`package.json`, `tauri.conf.json`, `Cargo.toml`). Nothing checks they agree.
12. **`node_modules` can fall behind `package-lock.json`.** It did on this machine until Phase 0's `npm install` (see 5.2). Run `npm install` after pulling a changed lock file.
13. **`dist/` exists, `target/release/` does not.** `npm run build` has been run since Phase 0, so `npm run preview` works; but no release exe or MSI has been built on this machine yet (only the debug exe from Aug 9).
14. **Stray files.** `a.json` at the repo root is a sample document-line JSON (`"index": "H1-L1"`, `"kind": "hook"`…); nothing imports it (Phase 0 committed it as-is because three chapters cite it). `public/` is empty. `src-tauri/B Roll Software.code-workspace` is a VS Code workspace pointing at `../..`; the build ignores it and git ignores it too.
15. **This folder is a git repository since Phase 0** (28 Aug 2026), with a husky pre-commit hook that runs `npm run check`. Commits that fail the type check or a test are refused.
16. **Debug vs release console.** In `tauri dev` a console window may appear behind the app (debug builds are console programs); in release it is hidden by the `windows_subsystem` attribute ([main.rs:4](../../src-tauri/src/main.rs#L4)). The page's own `console.log` output never goes to that console; it goes to the WebView2 devtools (Tauri enables them in debug builds by default — Tauri's documented behaviour, not set anywhere in this repo).
17. **`globals: true` in vitest is effectively unused** — every test imports `describe/it/expect` explicitly. Removing it would also require removing `"vitest/globals"` from `tsconfig.json`; leaving both is harmless.
18. **`beforeDevCommand` runs `npm run dev`, not Vite directly**, so any change you make to the `dev` script (flags, env) is picked up by Tauri too.

---

## 9. Check yourself

1. **Q:** What does `tsc --noEmit` do, and what does it *not* do?
   **A:** It type-checks every file under `src/` and `tests/` and exits non-zero on errors. It writes no JavaScript; Vite does the emitting.

2. **Q:** Why is `strictPort: true` in `vite.config.ts`?
   **A:** Because `tauri.conf.json` hard-codes `devUrl: http://localhost:5173`. If Vite silently moved to another port, the Tauri window would wait on an empty 5173.

3. **Q:** Name the two reasons Vite is told to ignore `src-tauri/` twice.
   **A:** cargo locks DLLs in `target/` during compiles and the watcher would crash with EBUSY and kill the dev command; and glob ignores were flaky on chokidar v4 / Node 24 on Windows, so a function matcher is added as a second form.

4. **Q:** In what order does `npm run tauri build` do its work, and where is the installer written?
   **A:** `npm run build` (tsc check, vite build → `dist/`) → `cargo build --release` (which embeds `../dist` via `generate_context!()`) → bundle → `src-tauri/target/release/bundle/msi/*.msi`.

5. **Q:** How does `platform.ts` know it is running inside the desktop app?
   **A:** `isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window` — Tauri injects that global before page scripts run; Chrome never has it.

6. **Q:** Which single Rust command does the frontend call, and from where?
   **A:** `env_var` in `main.rs`, called once from `docsStore.ts` (`invoke("env_var", { name: "OPENROUTER_API_KEY" })`).

7. **Q:** Why must `@tauri-apps/plugin-fs` be pinned to `2.5.1` in `package.json`?
   **A:** It is the JavaScript half of a plugin whose Rust half (`tauri-plugin-fs`) resolved to 2.5.1 in `Cargo.lock`; the two halves must match.

8. **Q:** Why does the Rust crate need the `protocol-asset` feature?
   **A:** It powers `convertFileSrc`, the asset protocol that lets the webview load local video/image files. The `assetProtocol` block in `tauri.conf.json` only configures it; the feature flag compiles it in.

9. **Q:** What does `moduleResolution: "bundler"` change?
   **A:** tsc resolves imports the way Vite does — honouring package `exports` maps and extension-less relative imports — instead of Node's classic rules.

10. **Q:** Where does a test get an IndexedDB from, given `environment: "node"`?
    **A:** From `import "fake-indexeddb/auto"` at the top of the test file, which installs an in-memory IndexedDB on Node's global.

11. **Q:** Before Phase 0, `npm run tauri dev` opened the app fine and all the tests passed, yet `npm run tauri build` failed before cargo even started. How could both be true?
    **A:** `tauri dev` runs Vite, and vitest runs the tests; both strip TypeScript types without checking them. `tauri build` first runs `npm run build`, which starts with `tsc --noEmit`, and tsc checks every file under `src/` — including, back then, three dead files (`NodeEditor.tsx`, `SourceEditor.tsx`, `PlayerModal.tsx`) that referenced store fields that no longer existed. tsc exited non-zero, `&&` stopped the chain, the Tauri CLI aborted. Phase 0 deleted the files; `npm run check` now catches this class of problem before a commit.
