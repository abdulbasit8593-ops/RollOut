# 2. Build, run and ship

## Purpose

B-Roll Canvas is two programs that ship as one. The first is a web page written in TypeScript and React: the canvas, the Studio, the Inspector, the stores, the media plane, the plugin host — everything the user sees and almost everything the app computes. The second is a small Rust program that opens a desktop window, puts Microsoft's WebView2 browser engine inside it and shows that page. The Rust side does only what a page cannot do by itself: play files straight from disk, open native dialogs, keep secrets in the OS keychain, run the localhost agent gateway and spawn the worker processes.

This chapter is about the machinery around those two programs: the tools that turn source into a running app, the scripts you type, the gates that refuse a bad commit, the three ways the app runs (desktop dev mode, the installed release build, plain browser mode), the worker binary and the Python environment that travel beside the app, every dependency and what it is for, and where the app's data lands on disk.

What we want from this machinery: the developer loop is fast (save a `.tsx` file and see it in the window within a second); nothing broken can be committed (a type error, a failing test, a raw colour literal or a stale docs mirror stops the commit); a release is one installer that carries the page, the shell and the worker binary; and the browser build keeps working with honest limits, so the UI can be developed and tested without Rust at all.

How we get there: Vite serves and bundles the page, `tsc` only checks the types, vitest runs the tests under plain Node, and `npm run check` chains them with two small gate scripts. Tauri's CLI runs Vite and cargo in the right order and embeds the built page into the exe. A husky pre-commit hook runs the gate before every commit; `scripts/verify.sh` adds the production build, the worker binary and the Rust gate at the end of a session. The worker is a separate binary the Rust side spawns; the Python environment is made once by a script and discovered by Rust, never bundled.

## Words you need

| Term | Meaning |
| --- | --- |
| Node.js (Node) | A program that runs JavaScript outside a browser. The build tools are JavaScript programs, so they need Node. The app itself never runs on Node — it runs in a browser engine. |
| npm | Node's package manager. It downloads libraries into `node_modules/` and runs the short commands under `"scripts"` in `package.json`. |
| dependency / devDependency | A library the app needs at run time / a library needed only to build or test. |
| lock file | `package-lock.json` and `Cargo.lock`: the exact version of every package installed, so every machine installs identical bits. |
| TypeScript (TS) | JavaScript plus types. A browser cannot run it; a tool must check it (`tsc`) or strip the types (Vite). |
| `tsc --noEmit` | The TypeScript compiler in check-only mode: it reports type errors and writes no files. |
| transpile | Convert source from one syntax to another without running it (here TSX → plain JavaScript). |
| bundle / bundler | One program reads every source file and its imports and writes a few combined, minified files a browser loads fast. Vite is the bundler. |
| Vite | The dev server and bundler. In dev it serves files one at a time and hot-reloads them; in build it writes `dist/`. |
| HMR (hot module replacement) | On save, the dev server pushes only the changed module into the running page. React Fast Refresh is HMR that keeps component state. |
| React | The UI library: the page is a tree of *components*, functions that return a piece of UI. |
| JSX / TSX | The `<Tag>` syntax inside JavaScript / TypeScript. Sugar for function calls; it must be transpiled. |
| React Flow (`@xyflow/react`) | The node-and-edge canvas library the Canvas tab is built on. |
| zustand | A small state-store library. A *store* is one object holding state plus the functions that change it; components subscribe to slices of it. |
| zod | A schema library. A *schema* describes the shape of a value and validates it at run time; every command's parameters and every manifest are zod schemas. |
| vitest | The test runner. It reads the same `vite.config.ts` and runs TypeScript directly, under plain Node. |
| Rust | A compiled, memory-safe language. The desktop shell and the media worker are written in it. |
| cargo | Rust's package manager and build tool. `Cargo.toml` lists crates; `Cargo.lock` pins them. |
| crate | A Rust package. |
| cargo workspace | Several crates sharing one `Cargo.lock` and one `target/` folder, built and tested together. |
| clippy | Rust's linter. `-D warnings` turns every warning into an error. |
| rustup | The installer and updater for the Rust toolchain. |
| MSVC build tools | Microsoft's C/C++ linker and Windows SDK. Rust's Windows toolchain needs them to link an exe. |
| Tauri | The framework that opens a window with a browser engine inside and lets the page call Rust. Version 2. |
| Tauri CLI | The `tauri` command (`tauri dev`, `tauri build`): it runs Vite and cargo in order and packages the result. |
| WebView2 | Microsoft's embeddable browser engine (Edge / Chromium). It renders the page inside the Tauri window on Windows. |
| IPC | The channel between the page and Rust. The page calls `invoke("name", args)`; Rust runs the function marked `#[tauri::command]`. |
| capability | Tauri's allow-list (`src-tauri/capabilities/default.json`): which plugin commands the window may call, on which paths. |
| asset protocol | A URL scheme that lets the page load a file from disk. `convertFileSrc(path)` makes such a URL. |
| `__TAURI_INTERNALS__` | A global object Tauri injects into the page before any script runs. Its presence is how the code knows it is inside the desktop app. |
| MSI | A Windows installer file. Tauri builds it with the WiX toolset. |
| debug build / release build | cargo's two modes: fast to compile with checks kept, or optimised for speed and size. They land in `target/debug/` and `target/release/`. |
| worker | A separate OS process the app spawns to do heavy work off the UI thread. Two exist: `media-worker` (Rust) and `python-worker` (Python). |
| external binary (`externalBin`) | A program Tauri copies next to the app exe when it bundles. Tauri's own word for it is *sidecar*; in this codebase *sidecar* means the Library's `.broll-library.json` file, so the docs say *worker binary*. |
| supervisor | The Rust module that spawns the workers, watches their heartbeats and restarts them (`src-tauri/src/supervisor.rs`). |
| NDJSON | Newline-delimited JSON: one JSON object per line. The worker wire. |
| venv | A Python *virtual environment*: a private folder with its own interpreter copy and packages. |
| pip | Python's package installer. |
| CUDA | NVIDIA's GPU compute platform. The CUDA build of torch runs Whisper about ten times faster than the CPU build. |
| husky | A tool that keeps git hooks inside the repo (`.husky/`) so they survive a clone. |
| git hook | A script git runs at a moment such as "before this commit". |
| gate | A check that must pass before something is allowed (a commit, a release, the end of a session). |
| ratchet | A gate that may only tighten: the baseline of allowed one-off colour literals can shrink, never grow. |
| IndexedDB | The browser's built-in database. Canvases, projects, documents, the Library catalog and the Studio's timelines live in it. |
| localStorage | The browser's small key-value store for per-machine preferences. |
| origin | Scheme + host + port of a page (`http://localhost:5173`). A browser keeps one set of databases per origin. |
| `$APPDATA` | Tauri's per-app data folder, named after the app identifier `com.tavio.brollcanvas`. |
| keychain | The OS's secret store (Windows Credential Manager). Plugin secrets live only there. |
| resource (`bundle.resources`) | A file Tauri copies into the installed app's resource folder. The Python worker script ships this way. |
| exit code | The number a program returns when it ends. `0` means ok; `a && b` runs `b` only when `a` returned `0`. |

## How it works

### The two halves and their tools

```text
                       SOURCE (what you edit)
 ┌────────────────────────────────────────┐   ┌──────────────────────────────────────────┐
 │  THE PAGE  (TypeScript + React)        │   │  THE SHELL  (Rust)                       │
 │  index.html → src/main.tsx → src/**    │   │  src-tauri/src/main.rs   window, keychain │
 │  vite.config.ts   serve / bundle / test│   │  src-tauri/src/gateway.rs  MCP gateway    │
 │  tsconfig.json    how tsc checks       │   │  src-tauri/src/supervisor.rs  workers     │
 │  package.json     scripts + JS deps    │   │  src-tauri/workers/media-worker/  a crate │
 │  tests/**         vitest suites        │   │  src-tauri/python/worker/  the Python one │
 │                                        │   │  src-tauri/Cargo.toml   the WORKSPACE     │
 │                                        │   │  src-tauri/tauri.conf.json  the contract  │
 └───────────────────┬────────────────────┘   └─────────────────────┬────────────────────┘
                     │ Node + npm + Vite + tsc + vitest              │ rustup + cargo + MSVC
                     ▼                                               ▼
 ┌────────────────────────────────────────┐   ┌──────────────────────────────────────────┐
 │ DEV:   http://localhost:5173           │   │ DEV:   target/debug/broll-canvas.exe     │
 │ BUILD: dist/ (index.html + assets/*)   │──▶│ BUILD: target/release/broll-canvas.exe   │
 └────────────────────────────────────────┘   │        with dist/ EMBEDDED inside, plus  │
                                              │        media-worker.exe beside it, plus  │
                                              │        python/worker/ as a resource      │
                                              │        → target/release/bundle/msi/*.msi │
                                              └─────────────────────┬────────────────────┘
                                                                    │ at run time
                                                                    ▼
                                        ┌───────────────────────────────────────────────┐
                                        │ a window → WebView2 renders the page          │
                                        │ page ⇄ Rust over IPC (invoke) + Tauri events  │
                                        │ Rust spawns media-worker / python-worker      │
                                        │ Rust listens on 127.0.0.1 for an agent        │
                                        └───────────────────────────────────────────────┘
```

The page and the shell are built by different tools that cannot read each other's configuration. `tauri.conf.json` is the contract between them: which command starts the page, which URL the window loads in dev, which folder gets embedded in release, which binaries and resources ride along.

The single most important fact: **the desktop app and the browser build run the same page code**. The only difference is whether `window.__TAURI_INTERNALS__` exists. [platform.ts](../../src/platform/platform.ts) computes `isTauri` from it once, and every desktop-only feature checks that flag and steps aside in the browser.

### The tools, one line each

- **Node.js** runs the build tools; **npm** installs the packages and runs the scripts.
- **Vite** serves the page in dev with HMR and bundles it into `dist/` for release. It strips TypeScript types; it never checks them.
- **TypeScript (`tsc`)** checks the types of everything under `src/` and `tests/` and writes nothing.
- **React** draws the UI; **React Dom** mounts it on `<div id="root">`.
- **React Flow** is the canvas: nodes, edges, the viewport, box selection.
- **zustand** holds the app's state in small stores components subscribe to.
- **zod** validates every command's parameters, every manifest and every wire message at run time.
- **vitest** runs the suites under `tests/` in plain Node.
- **Tauri CLI** orchestrates: `tauri dev` starts Vite then cargo; `tauri build` runs the production build, cargo in release mode, then the installer.
- **cargo** compiles the shell and the media worker (one workspace); **rustup** installs it; the **MSVC build tools** link the exe.
- **WebView2** renders the page inside the window; **WiX** (downloaded by the Tauri CLI on first use) makes the MSI.
- **husky** installs the pre-commit hook; **Git Bash** runs it and `verify.sh`.
- **Python 3.9+ / pip / venv** make the environment for the Python worker.

### The npm scripts

Every script lives in [package.json](../../package.json).

| Script | Command | What it does | Who runs it |
| --- | --- | --- | --- |
| `npm run dev` | `vite` | Starts the dev server on port 5173 with HMR. Browser mode. | You; the Tauri CLI through `beforeDevCommand`. |
| `npm run build` | `tsc --noEmit && vite build` | Type-checks `src/` and `tests/`, then bundles the page into `dist/`. The `&&` means the bundle only happens when the check passes. | You (before ending a session); the Tauri CLI through `beforeBuildCommand`. |
| `npm run preview` | `vite preview` | Serves an existing `dist/` on a local port, so you can look at the production bundle in a browser. | Manual only. |
| `npm run test` | `vitest run` | Runs every `tests/**/*.test.ts` once and exits. | You; `check`. |
| `npm run check` | `tsc --noEmit && vitest run && node scripts/check-theme-tokens.mjs && node scripts/sync-skills.mjs --check` | The commit gate: types, tests, the theme-token gate, the skills-mirror drift check. | You before every commit; the pre-commit hook. |
| `npm run tauri` | `tauri` | Pass-through to the Tauri CLI: `npm run tauri dev`, `npm run tauri build`. | You. |
| `prepare` | `husky` | An npm lifecycle script: it runs by itself at the end of `npm install` and installs the git hooks from `.husky/`. Never typed by hand. | npm. |

The scripts under `scripts/` that you run by hand:

| Script | What it does |
| --- | --- |
| [scripts/build-worker.mjs](../../scripts/build-worker.mjs) | Builds `media-worker` in release mode and places it at `src-tauri/binaries/media-worker-<triple>.exe`, where both `tauri dev` and `tauri build` find it. Run once, and again when the worker's source changes. |
| [scripts/setup-python.mjs](../../scripts/setup-python.mjs) | Makes `src-tauri/python/.venv` from `requirements.txt` (`--cuda` for the NVIDIA torch). Run once; re-run when the requirements change. |
| [scripts/verify.sh](../../scripts/verify.sh) | The full session gate (below). Runs under Git Bash. |
| [scripts/check-theme-tokens.mjs](../../scripts/check-theme-tokens.mjs) | The stylesheet's test (part of `check`). `--update` rewrites the literal baseline when a literal is removed. |
| [scripts/sync-skills.mjs](../../scripts/sync-skills.mjs) | Mirrors every in-repo plugin's `docs/` into `.claude/skills/bcv-plugin-<id>/`. `--check` verifies without writing. |
| [scripts/scaffold.mjs](../../scripts/scaffold.mjs) | Stamps a new plugin folder (manifest, `activate`, docs page, test). |

### The gates

A *gate* is a check that must pass before something is allowed. There are three levels.

**`npm run check` — before every commit.** Four steps, in order; the first failure stops the chain.

| Step | What it proves | What makes it fail |
| --- | --- | --- |
| `tsc --noEmit` | Every file under `src/` and `tests/` type-checks. | A type error anywhere — including in a test. |
| `vitest run` | Every suite under `tests/` passes. Vitest runs in Node: kernel code never touches the DOM or Tauri directly, so it needs no browser. | A failing assertion; a suite that imports the DOM. |
| `check-theme-tokens.mjs` | The stylesheet is honest: `DEFAULT_TOKENS` in [themes.ts](../../src/theme/themes.ts) equals the `:root` block of [styles.css](../../src/styles.css) name for name and value for value; no raw colour literal below `:root` beyond the pinned baseline ([theme-literals.baseline.txt](../../scripts/theme-literals.baseline.txt)); no raw `ui-monospace` stack; every fallback-less `var(--x)` names a token that exists. | A new hex / `rgb()` / `hsl()` literal; a token that differs between CSS and TS; a misspelled `var(--x)` (which silently voids the whole declaration). |
| `sync-skills.mjs --check` | `.claude/skills/bcv-plugin-<id>/` mirrors `src/plugins/<id>/docs/` byte for byte. | A plugin doc edited without re-running the writer (the hook does it); an orphaned mirror. |

**`npm run build` — before ending a session.** The same type check, then the real production bundle. It exists as its own gate because the bundle can fail where the type check passes (a dynamic `import()` of a missing file, a CSS import, an asset the bundler cannot resolve).

**`scripts/verify.sh` — the full gate.** Bash, run from Git Bash. In order: `npm run check`, `npm run build`, `node scripts/build-worker.mjs`, then in `src-tauri/`: `cargo check --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`; then two greps — a vocabulary gate (retired product names must stay at zero hits in `src/`, `README.md` and the whole architecture guide) and the doorway gate (no `.tsx` file outside `src/commands/` calls a doorway function such as `ingestFiles(` directly — UI dispatches commands; [tests/commandGate.test.ts](../../tests/commandGate.test.ts) holds the full list).

**The Rust gate by hand.** The pre-commit hook is JavaScript-only, because a cargo build per commit takes minutes. Any commit that touches `src-tauri/` therefore runs `cargo check && cargo clippy -- -D warnings && cargo test` by hand (or `verify.sh`, which runs them for the whole workspace).

**The pre-commit hook.** [.husky/pre-commit](../../.husky/pre-commit) is two lines:

```text
node scripts/sync-skills.mjs && git add .claude/skills
npm run check
```

Life of a commit:

```text
 git commit
   │
   ├─ git reads core.hooksPath = .husky/_  →  .husky/_/pre-commit  →  .husky/_/h  →  .husky/pre-commit
   │
   ├─ 1. sync-skills.mjs WRITES the mirrors of every src/plugins/*/docs/ and stages them
   │      (so a docs edit and its mirror always land in the same commit)
   │
   ├─ 2. npm run check
   │      tsc ─▶ vitest ─▶ theme gate ─▶ sync-skills --check
   │      any non-zero exit code → "husky - pre-commit script failed" → the commit is REFUSED
   │
   └─ exit 0 → the commit is written
```

`npm install` runs `prepare`, which runs `husky`, which sets git's `core.hooksPath` to `.husky/_` and writes the shims there. The hook itself is versioned in `.husky/pre-commit`, so it survives a fresh clone.

### Three ways to run

| Mode | Command | What runs | Data lives in |
| --- | --- | --- | --- |
| Desktop dev | `npm run tauri dev` | Vite on 5173 + a debug `broll-canvas.exe` whose window loads `http://localhost:5173`. HMR works inside the window. Rust edits recompile and relaunch. | The WebView2 profile, origin `http://localhost:5173`. |
| Release | `npm run tauri build`, then the MSI | A release exe with `dist/` embedded; the window loads Tauri's internal origin. No Vite, no Node. | The WebView2 profile, Tauri's release origin — a **different** database from dev mode. |
| Browser | `npm run dev`, open `http://localhost:5173` in Chrome | Vite only. `isTauri` is `false`. | Chrome's own profile — a third, separate database. |

**What browser mode cannot do.** Every one of these is a feature-detect on `isTauri`; none of them crashes (I1):

- Real file paths: a dropped or picked file becomes a session-only `blob:` URL (`ephemeral: true`, the "session" badge) and is gone on reload. The Import button opens an `<input type="file">` instead of the native dialog.
- Disk playback through the asset protocol; the Library cannot scan a directory or write its `.broll-library.json` sidecar; exports go to the browser's Downloads folder instead of a picked folder; a canvas exported as JSON downloads instead of saving to a chosen path.
- Workers: there is no supervisor, so `worker.kill` answers `NOT_AVAILABLE` ("Workers need the desktop app") and the Library's fingerprinting runs in the page — the same digest, slower.
- The agent gateway: [agent/wiring.ts](../../src/agent/wiring.ts) returns at once when `isTauri` is false.
- Installed plugins: [installedWiring.ts](../../src/plugins/installedWiring.ts) passes `fs: null`, so nothing is discovered under `$APPDATA/plugins/`.
- The keychain: secrets fall to the IndexedDB store in [secrets.ts](../../src/kernel/services/secrets.ts), marked `secure: false`, and every secret field shows a "stored unencrypted — dev mode" warning.
- The interface scale: [uiScale.ts](../../src/shell/uiScale.ts) uses the WebView's own zoom in Tauri and CSS `zoom` on the root element in a browser.

Two environment switches are read by Rust at launch (the page never reads the environment): `BCV_AGENT_DISABLE=1` keeps the gateway off; `BCV_WORKER_DISABLE=1` skips the supervisor, and the page falls back to in-page hashing.

### Life of `npm run tauri dev`

```text
 you            npm             tauri CLI                 Vite                cargo              window
  │ tauri dev    │                │                         │                    │                  │
  ├─────────────▶│ "tauri" script │                         │                    │                  │
  │              ├───────────────▶│ read tauri.conf.json    │                    │                  │
  │              │                ├─ beforeDevCommand ─────▶│ npm run dev        │                  │
  │              │                │                         │ listen :5173       │                  │
  │              │                │◀── poll devUrl until 5173 answers ──┘        │                  │
  │              │                ├─ cargo run (debug, the app crate) ──────────▶│ build.rs, compile│
  │              │                │                         │                    ├─ start exe ─────▶│ open
  │              │                │                         │◀──── GET / ────────┼──────────────────┤ load devUrl
  │              │                │                         │  index.html, JS    │                  │ splash → app
  │              │                │                         │◀── HMR websocket ──┼──────────────────┤ live edits
```

1. npm runs the `tauri` script with the argument `dev`. The CLI reads the `build` section of [tauri.conf.json](../../src-tauri/tauri.conf.json): `beforeDevCommand: "npm run dev"`, `devUrl: "http://localhost:5173"`.
2. The CLI starts `npm run dev`. Vite loads [vite.config.ts](../../vite.config.ts), registers the React plugin, and listens on port 5173 with `strictPort: true` — if the port is busy it fails loudly instead of moving to 5174, because the CLI is about to wait on exactly 5173.
3. Vite's file watcher ignores `src-tauri/` twice over (a glob and a function matcher). cargo locks DLLs under `src-tauri/target/` while compiling; a watcher that touches one dies with `EBUSY` and takes the whole dev command with it.
4. The CLI polls `devUrl` until Vite answers, then runs cargo in debug mode inside `src-tauri/`. cargo first runs [build.rs](../../src-tauri/build.rs) (`tauri_build::build()`), which validates `tauri.conf.json` and the capability file, writes `src-tauri/gen/schemas/`, and on Windows compiles a resource file with the icon and version. Then it compiles [main.rs](../../src-tauri/src/main.rs) with the crates in [Cargo.toml](../../src-tauri/Cargo.toml). The first compile takes minutes; later ones are incremental.
5. cargo starts `target/debug/broll-canvas.exe`. `main()` mounts the dialog and fs plugins, starts the gateway and the supervisor in `.setup()`, registers the IPC commands, and runs the Tauri event loop. The window opens maximized with the dark `backgroundColor` from the config, and loads `devUrl`.
6. Before any page script runs, Tauri injects `window.__TAURI_INTERNALS__`. `isTauri` is `true`.
7. The supervisor looks for the worker binary and the Python venv (below). A missing one is an `unavailable` row in Processes → Workers with the sentence that fixes it; the app runs regardless.
8. Save a `.tsx` file: Vite pushes the module over the HMR websocket and React swaps the component in place. Save a `.rs` file: the Tauri CLI (which watches `src-tauri/` itself) recompiles and relaunches the window.

### Life of `npm run tauri build` (the release build)

```text
 npm run tauri build
   │
   ├─▶ tauri CLI reads tauri.conf.json
   │     ├─ beforeBuildCommand: "npm run build"  ──▶ tsc --noEmit ──▶ vite build ──▶ dist/
   │     └─ frontendDist: "../dist"  (relative to src-tauri/)
   │
   ├─▶ cargo build --release   (in src-tauri/)
   │     ├─ build.rs → tauri_build::build()   (schemas, Windows resource: icon + version)
   │     ├─ main.rs: tauri::generate_context!()  ──▶ reads tauri.conf.json,
   │     │                                           EMBEDS every file of ../dist into the exe
   │     └─ output: src-tauri/target/release/broll-canvas.exe
   │
   └─▶ bundle  ("bundle": active, targets ["msi"])
         ├─ externalBin: binaries/media-worker  → src-tauri/binaries/media-worker-<triple>.exe
         │                                         copied beside the exe as media-worker.exe
         ├─ resources: python/worker/*          → the installed resource folder
         ├─ icon: icons/icon.ico, icons/icon.png
         └─ WiX ──▶ src-tauri/target/release/bundle/msi/<productName>_<version>_x64_en-US.msi
```

1. The CLI runs `npm run build`. A type error anywhere (tests included) stops the release here — a release can never ship one.
2. `vite build` reads [index.html](../../index.html) as the entry, follows `/src/main.tsx` and every import, transpiles, bundles, minifies and writes `dist/`: an `index.html` whose tags point at `assets/index-<hash>.js` and `assets/index-<hash>.css`, plus one chunk per dynamic `import()` that the bundler split out (the Tauri bridges — `workerBridge`, `agentBridge` — and the document canvas builder). The hashes change with the content, so no browser ever caches a stale file. The Docs Hub's handbook is inside that JavaScript: [docs-hub/sources.ts](../../src/plugins/docs-hub/sources.ts) imports `docs/handbook/**/*.md` and every in-repo plugin's `docs/` with `import.meta.glob(..., { query: "?raw", eager: true })`, so the text is frozen into the bundle at build time and needs no server.
3. cargo builds the workspace in release mode. `tauri::generate_context!()` in `main.rs` reads `frontendDist` and compiles every file of `dist/` into the binary as data. The `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` line takes effect: the release exe is a GUI program with no console window behind it.
4. The bundle step needs `src-tauri/binaries/media-worker-<triple>.exe` to exist — `bundle.externalBin` names `binaries/media-worker` and Tauri appends the host triple and extension itself. A missing file fails `tauri build` outright; `node scripts/build-worker.mjs` makes it.
5. WiX writes the MSI under `src-tauri/target/release/bundle/msi/`. The MSI installs the WebView2 runtime when the machine lacks it (Tauri's default).

The installed app serves its page from Tauri's internal origin, so its IndexedDB is a different database from the dev one. Nothing syncs them.

### Life of a page load

The same in every mode.

1. The engine parses [index.html](../../index.html). The `<head>` holds a `<style>` block and a `<div id="splash" class="boot">` that paint **before a single byte of the bundle arrives**: the window is never white. The colours are the Graphite theme's defaults written out by hand, because `index.html` cannot read CSS variables that do not exist yet. [BootSplash.tsx](../../src/BootSplash.tsx), React's own boot overlay, uses the same class names, so the handoff from the static splash to the live one is invisible. The Google Fonts stylesheet loads with `media="print"` and flips to `all` on load, so the fonts never block the first paint; until they arrive the splash uses the system font stack.
2. `<script type="module" src="/src/main.tsx">` asks for a TypeScript file. In dev, Vite transpiles it on request; in a build, the tag already points at the hashed bundle.
3. [main.tsx](../../src/main.tsx) imports React Flow's stylesheet and `styles.css`, logs `[boot] main.tsx <ms>`, installs two global listeners (`error`, `unhandledrejection`) so a crash while loading is never silent, imports `BrollCanvasApp` and renders it into `#root` inside `StrictMode`.
4. `BrollCanvasApp` boots the kernel ([chapter 4](04-the-kernel.md) owns `initApp`); the boot steps report into the splash until the first canvas is ready.

### The worker binary

[src-tauri/workers/media-worker/](../../src-tauri/workers/media-worker/Cargo.toml) is a member of the cargo workspace rooted at [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml): one lockfile, one `target/`, and the same `cargo check / clippy / test` gate. It speaks NDJSON on stdio (`hello`, `heartbeat`, `result`, `log`; reads `task` / `cancel` / `shutdown`) and exits by itself when its stdin closes, so a dying app leaves no orphan. Its one real job is `hashFile`: the Library's content fingerprint, byte-identical to `fingerprintPath` in [libraryFs.ts](../../src/plugins/library/libraryFs.ts) — six digests are pinned as literals in both languages ([tests/workerHash.test.ts](../../tests/workerHash.test.ts), [tests/libraryFsFallback.test.ts](../../tests/libraryFsFallback.test.ts), the crate's `#[test]`s), so a change on one side goes red.

[scripts/build-worker.mjs](../../scripts/build-worker.mjs) runs `cargo build --release -p media-worker` and copies the exe to `src-tauri/binaries/media-worker-<triple>.exe`. The triple is asked of `rustc -vV` itself: a hard-coded triple mis-names the binary on any other machine and fails `tauri build` with a bare `ENOENT`. `src-tauri/binaries/` is git-ignored.

How the running app finds it — `worker_candidates` in [supervisor.rs](../../src-tauri/src/supervisor.rs):

```text
 1. <exe dir>/media-worker.exe             (a bundled install: Tauri renames the external binary)
 2. <exe dir>/media-worker-<triple>.exe    (the un-renamed name)
 3. <exe dir>/../../binaries/<triple>.exe  DEBUG BUILDS ONLY — the dev exe sits in
                                            src-tauri/target/debug/, so this is src-tauri/binaries/
 4. <exe dir>/media-worker                 (non-Windows)
```

Candidate 3 is compiled in only under `#[cfg(debug_assertions)]`: a release exe must never execute a program from outside its own folder. No candidate found → the Workers row says `unavailable` with "run scripts/build-worker.mjs", and every scan hashes in the page instead.

A new worker is: a workspace member under `src-tauri/workers/`, a `bundle.externalBin` entry, a step in `build-worker.mjs`, and a `WorkerSpec` row in the supervisor's table. The webview never names a program to run.

### The Python environment

The second worker is a Python script, [broll_worker.py](../../src-tauri/python/worker/broll_worker.py), speaking the same NDJSON to the same supervisor. It runs Whisper (word-level transcription through `faster-whisper`) and Demucs (vocal separation), with PyAV decoding a video's audio directly so no ffmpeg is needed on the machine. The packages are in [requirements.txt](../../src-tauri/python/requirements.txt).

The interpreter is **discovered by Rust**, never named by the page and never taken from `PATH` — `python_roots` in `supervisor.rs`:

```text
 roots, in order:  <exe dir>  ·  <resource dir>  ·  <exe dir>/../..  (DEBUG builds only = the repo's src-tauri/)
 interpreter:      <root>/python/.venv/Scripts/python.exe   (first one that exists)
 else:             the file PYTHON_WORKER_EXE points at
 else:             the python-worker row is `unavailable` with "run scripts/setup-python.mjs once"
```

A bare `python` on `PATH` is an unknown interpreter with unknown packages — not a worker.

[scripts/setup-python.mjs](../../scripts/setup-python.mjs) makes the venv: it finds a Python 3.9+ (`py -3`, then `python`), creates `src-tauri/python/.venv`, upgrades pip, installs the requirements, and checks that `faster_whisper`, `demucs` and `torch` import. `--cuda` installs the CUDA 12.6 torch wheels first (`--cuda=cu130` for a newer index) **after uninstalling any CPU torch**, because pip treats `2.x+cpu` and `2.x+cu126` as the same version and would keep the CPU one. The first transcription downloads the Whisper weights into the HuggingFace cache (about 3 GB for `large-v3`); Demucs downloads its model on first use.

**Why the venv is not bundled.** Torch plus the model weights are gigabytes, and the right torch depends on the hardware (CPU wheels or CUDA wheels for a given driver) — an installer cannot choose for the user. So the MSI ships only the script (`bundle.resources: ["python/worker/*"]`) and the user runs the setup script once; the Processes tab says so plainly when the venv is missing, and the model nodes refuse with the same sentence. The venv folder is git-ignored.

### The configuration files

**[vite.config.ts](../../vite.config.ts)** — how Vite serves, bundles and tests.

| Setting | Meaning | Why |
| --- | --- | --- |
| `define: { __APP_VERSION__ }` | The `version` from `package.json` becomes a global (declared in [globals.d.ts](../../src/globals.d.ts)). | One source of truth for the version the shell bar shows and "Copy for AI" embeds. |
| `plugins: [react()]` | JSX transform + Fast Refresh. | |
| `clearScreen: false` | Vite does not wipe the terminal. | cargo's messages stay visible under `tauri dev`. |
| `server.port: 5173`, `strictPort: true` | Listen on 5173 or fail. | `devUrl` in `tauri.conf.json` is hard-coded. |
| `server.watch.ignored` (a glob **and** a function) | Never watch `src-tauri/`. | The `EBUSY` crash; glob ignores are flaky on chokidar v4 / Node 24 on Windows, so the function form backs it up. |
| `test.environment: "node"` | Tests get no DOM. | Kernel code must be DOM-optional; a suite that needs `window` is a design smell. |
| `test.include: ["tests/**/*.test.ts"]` | Only `tests/` holds tests. | One place to look; `scaffold.mjs` writes there. |
| `test.setupFiles: ["tests/setup.ts"]` | Arms the provider plugin's node types before every file, as `activate()` does in the app. | Registrations live in `activate()`, never at module evaluation; every suite that creates a generator needs them. |
| `test.isolate: true` | Each test file runs in its own worker. | Module-level registries (node types, inspector sections, the stores) are singletons files register into at import time — sharing them across files would leak state. Never run with `--no-isolate`. |

**[tsconfig.json](../../tsconfig.json)** — how `tsc` checks. `target`/`lib` ES2022 + DOM; `module: ESNext` with `moduleResolution: "bundler"` (resolve imports the way Vite does); `jsx: "react-jsx"` (no `import React` needed); `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`; `skipLibCheck` (do not re-check `node_modules` types); `noEmit`; `types: ["vite/client", "vitest/globals"]`; `include: ["src", "tests"]` — not `vite.config.ts`, not `src-tauri/`. There is no `@types/node`: tests that need to read source text use Vite's `import.meta.glob(..., { query: "?raw" })` instead of `node:fs`.

**[index.html](../../index.html)** — the one page: the static splash (above), the non-blocking font link, `<div id="root">`, the module script. An empty inline icon (`href="data:,"`) stops the browser from requesting `/favicon.ico`; the window's icon comes from `src-tauri/icons/`. `public/` exists and is empty.

**[src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json)** — the contract. `productName`, `version`, `identifier: "com.tavio.brollcanvas"` (names the data folder and the MSI's upgrade identity). The `build` section: `beforeDevCommand`, `devUrl`, `beforeBuildCommand`, `frontendDist: "../dist"`. The `app.windows[0]` entry: title, `1500×940`, `maximized: true`, `backgroundColor: "#121212"` (the splash's colour, so no white flash before the page paints), `dragDropEnabled` (real file paths on drop) and `zoomHotkeysEnabled` ([chapter 3](03-the-desktop-shell.md) explains both). `security.csp: null` and `assetProtocol.scope: ["**"]` (the page may load any file on disk through the asset protocol). The `bundle` section: `active`, `targets: ["msi"]`, `externalBin: ["binaries/media-worker"]`, `icon`, `resources: ["python/worker/*"]`.

**[src-tauri/Cargo.toml](../../src-tauri/Cargo.toml)** — a `[workspace]` with `members = ["workers/media-worker"]`, then the app crate. Its dependencies, and why each exists: `tauri` with `protocol-asset` (powers `convertFileSrc`); `tauri-plugin-dialog`, `tauri-plugin-fs` (native dialogs, disk access — their npm halves must match); `serde` / `serde_json` (IPC payloads); `keyring` with `windows-native` (**required** — without a platform feature, keyring 3 is a mock that persists nothing); `axum` (the MCP gateway's HTTP server, the one crate added for it); `tokio` with `process` (the supervisor spawns through `tokio::process`); `uuid` (request ids); `sysinfo` pinned exactly at `=0.39.6` with default features off and only `system` (worker CPU / RSS at 1 Hz; a pre-1.0 crate whose API renames across minor versions). The worker crate needs only `serde`, `serde_json` and `sha2`.

**[src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json)** — the allow-list for the `main` window: `core:default`, `core:webview:allow-set-webview-zoom` (the interface scale), `dialog:default`, and the fs permissions the Library and the exporters need, scoped `**`; `fs:allow-remove` is the one narrow grant, scoped to `$APPDATA/plugins/*` and `$APPDATA/plugins/**` so uninstalling a plugin can delete its folder and nothing else. Worker spawning needs **no** entry: capabilities gate page→Rust calls, and the supervisor spawns from Rust.

### Every dependency

Runtime dependencies (they ship in the bundle):

| Package | What it is | What it is for here |
| --- | --- | --- |
| `@phosphor-icons/react` | An icon set. | The chrome's icons (the shell bar, tabs, panels). Imported **per icon path** (`@phosphor-icons/react/dist/csr/<Name>`), never the barrel. |
| `@tauri-apps/api` | Tauri's JavaScript side: `invoke`, `convertFileSrc`, `getCurrentWebview`, `listen`. | The three bridge files under `src/platform/` and the few Tauri-only modules. |
| `@tauri-apps/plugin-dialog` | The native open / save dialog. | Import media, pick a Library folder, save a canvas JSON. |
| `@tauri-apps/plugin-fs` (pinned exactly) | Disk access: `readDir`, `stat`, `open` + seek, `readFile`, `writeFile`, `copyFile`, `remove`. | Library scans and fingerprints, sidecar files, exports, installed plugins. Pinned because its Rust half must match. |
| `@xyflow/react` | React Flow. | The canvas. |
| `fflate` (pinned exactly) | A tiny zip library. | A `.docx` is a zip of XML (the Documents tab); a plugin bundle is a zip. |
| `gsap` (pinned exactly) | A tween (animation) library. | Menus and the Prompts gallery move smoothly. |
| `idb` | A promise wrapper over IndexedDB. | Every `broll-*` database. |
| `lucide-react` | An icon set. | The long tail of icons; plugin sidebar icons resolve from a curated name map so the whole set never enters the bundle. |
| `marked` (pinned exactly) | A Markdown parser. | The Docs Hub **lexes** with it and walks the tokens into React elements; raw HTML renders as visible text. Never `innerHTML`. |
| `react`, `react-dom` | The UI library and its browser renderer. | Everything. |
| `zod` | Run-time schemas. | Command params and results, manifests, settings, the worker wire, the canvas JSON. |
| `zustand` | State stores. | `appStore`, `canvasStore`, the plugins' stores. |

Dev dependencies (build and test only):

| Package | What it is for |
| --- | --- |
| `@tauri-apps/cli` | The `tauri` command. Ships a native binary per OS. |
| `@types/react`, `@types/react-dom` | Type definitions so `tsc` understands React. |
| `@vitejs/plugin-react` | JSX transform + Fast Refresh for Vite. |
| `fake-indexeddb` | An in-memory IndexedDB so storage tests run under Node (`import "fake-indexeddb/auto"` first). |
| `husky` | The pre-commit hook. |
| `typescript` (`~5.9`) | The `tsc` compiler; kept on one minor line. |
| `vite` | Dev server + bundler. |
| `vitest` | The test runner. |

A new dependency is **ask-first**: each one is bundle weight, a supply-chain trust decision and one more thing vitest must transform.

### Where the data lives on disk

```text
 %LOCALAPPDATA%\com.tavio.brollcanvas\EBWebView\      the WebView2 profile
   └─ Default\IndexedDB\<origin>.indexeddb.leveldb     every broll-* database of that origin
   └─ Local Storage                                    the bcv:* preferences (panel widths, the
                                                       Studio layout, the terminal state, key bindings)
 $APPDATA (Tauri's app-data folder, named after the identifier)
   ├─ plugins/<id>/                                    installed plugins (plugin.json, ui/bundle.js, docs/)
   └─ python-models/<nodeId>.<ext>                     a generated clip written ONCE for the Python worker
 Windows Credential Manager, service bcv/<pluginId>    every plugin secret
 <each Library root>/.broll-library.json               the Library's portable sidecar manifest
 the HuggingFace cache                                 Whisper and Demucs weights (first use)
 the repo (all git-ignored):                           dist/  src-tauri/target/  src-tauri/binaries/
                                                       src-tauri/gen/  src-tauri/python/.venv
```

The browser keeps one set of databases per *origin*, so dev mode (`http://localhost:5173`), the installed release (Tauri's internal origin) and Chrome (its own profile) are three separate stores. Every database name starts with `broll-` and is listed in [databases.ts](../../src/kernel/services/databases.ts) (plugin databases join through `ctx.databases.open`, whose names must start with `broll-<pluginId>`), so a factory reset can delete all of them and leave nothing behind. Media bytes are written once into the blob store inside `broll-canvas`; disk files are never copied — the Library is a catalog, and a card points at the path.

## Decisions

### The toolchain

| Decision | Why | What we rejected |
| --- | --- | --- |
| The app is a web page plus a thin Rust shell; the page holds the logic, Rust holds the window, the asset protocol, dialogs, the keychain, the gateway and the supervisor. | The page is one mountable component that tests and the browser build can run without Rust; logic in Rust would not move with it. | Media logic in Rust (faster, but a second codebase and no browser mode). |
| `npm run build` is `tsc --noEmit && vite build`: the compiler only checks, the bundler only strips. | esbuild cannot type-check and `tsc` is too slow to run on every save; together they give speed in dev and safety at build. | A type-checking dev server (slow saves). |
| Vite listens on 5173 with `strictPort: true`. | `devUrl` in `tauri.conf.json` is hard-coded; a silent move to 5174 would leave the window waiting on an empty port. | Letting Vite pick a free port. |
| Vite never watches `src-tauri/`, with a glob **and** a function matcher. | cargo locks DLLs in `target/` mid-compile; the watcher dies with `EBUSY` and kills the whole dev command. Glob ignores are flaky on chokidar v4 / Node 24 on Windows. | One glob only. |
| `clearScreen: false`. | cargo's output stays readable when Tauri runs Vite for you. | Vite's default. |
| `__APP_VERSION__` is defined from `package.json` in `vite.config.ts`. | One source of truth for the version the UI prints; `package.json` is where npm reads it anyway. | A literal in the shell bar. (The same string still lives in `tauri.conf.json` and `Cargo.toml`, synced by hand.) |
| `tsconfig.json` includes `tests/`; a type error in a test blocks the build. | Tests stay honest — a test that fails to type-check is a test that lies. | Checking `src/` only. |
| `moduleResolution: "bundler"`. | Imports resolve the way Vite resolves them (package `exports` maps, extension-less relative paths). | Node's classic resolution. |
| No `@types/node`; tests read source text through `import.meta.glob(?raw)`. | A new dependency is ask-first, and Vite's glob does the job. | `@types/node` + `readFileSync`. |
| The Rust side is a cargo **workspace** with the media worker as a member. | One lockfile, one `target/`, one `cargo check / clippy / test` gate covers both. | A standalone crate with a second lockfile. |
| The first worker is a Rust binary, not a Node one. | No JavaScript-to-binary tooling exists here; a Rust bin is about 1 MB and built by the toolchain that already gates every commit; the NDJSON protocol is language-agnostic, so a Node or ffmpeg worker plugs into the same supervisor later. | Node single-executable builds (experimental, ~80 MB, a new toolchain). |
| Workers live under `src-tauri/workers/`, not a top-level `workers/`. | The workspace and Vite's watcher exclusion both cover it without extra configuration. | A top-level folder (a second ignore rule, a path outside the workspace). |
| `keyring` carries `windows-native`. | Without a platform feature, keyring 3 falls back to a mock store that persists nothing — secrets would vanish on restart. | The default features. |
| `sysinfo` is pinned exactly with default features off. | A pre-1.0 crate whose API renames across minor versions; only process CPU / RSS is needed (`system`), not disks or network. | A caret range; all features. |
| `tauri` carries `protocol-asset`. | `convertFileSrc` is how the page plays a disk file without copying it; the config's `assetProtocol` block does nothing without the feature. | Copying media into the app's store. |

### Gates and tests

| Decision | Why | What we rejected |
| --- | --- | --- |
| `npm run check` runs before every commit; `npm run build` before every session ends. | The type check and the tests are cheap and catch most breakage; the bundle catches what only a bundler sees. | Running only the tests. |
| The pre-commit hook is husky v9, versioned in `.husky/`. | It survives a clone and runs in Git for Windows' `sh`. | A hand-written `.git/hooks/pre-commit` (unversioned, lost on re-clone). |
| The hook **writes** the skills mirror and stages it, then `check` **verifies** with `--check`. | Plugin docs and their mirror always land in the same commit; the developer never thinks about the mirror; the verify step keeps drift out of history. | Build-time-only mirroring; a hook that only verifies. |
| The hook stays JavaScript-only; Rust-touching commits run `cargo check && cargo clippy -- -D warnings && cargo test` by hand, and `verify.sh` runs them for the workspace. | A cargo build per commit takes minutes on this machine. | cargo in the hook (too slow); no Rust gate at all (silent bit-rot). |
| The theme gate is a script, not a vitest test. | vitest's Node environment returns an empty string for `styles.css?raw` — CSS is not processed — so a test cannot read the stylesheet; a gate that cannot read the file is no gate. | `@types/node` in a test; CSS processing in vitest for one test. |
| The gate compares `DEFAULT_TOKENS` with `:root` name for name and value for value. | A theme is a token map; the TS side and the CSS side must agree or a theme applies half a palette. | Trusting one side. |
| A ratchet on one-off colour literals below `:root`, pinned in a baseline file: a new literal fails, a removed one may tighten the baseline. | A theme changes colours, not layout; not every hex value can carry an honest semantic name, so the remaining ones are pinned and may only shrink. | Tokenizing every literal with generated names. |
| A fallback-less `var(--x)` that resolves to nothing fails the gate. | CSS silently voids the whole declaration on an unresolvable variable; a misspelled token once erased a card's entire border with nothing going red. | Trusting the browser. |
| `sync-skills.mjs` touches only folders whose `SKILL.md` carries the **full** comment prefix `<!-- AUTO-SYNCED from src/plugins/`. | Hand-written skills must be untouchable by tooling; a bare-word marker once mistook a hand-written skill for an orphaned mirror and deleted it. | Renaming the marker (old mirrors would orphan); excluding folders by a name list (rots). |
| `verify.sh` is Bash under Git Bash. | Git for Windows ships it; husky's hooks run in the same `sh`. | A Node `.mjs` verify script. |
| `verify.sh` carries a vocabulary grep over `src/`, `README.md` and the whole architecture guide. | A retired product name must never creep back into the code or the docs; history belongs in `CHANGELOG.md`, which the grep does not cover. | No gate on docs. |
| `verify.sh` carries the doorway grep, and `tests/commandGate.test.ts` holds the full list. | UI files dispatch commands; a `.tsx` that calls `ingestFiles()` directly bypasses the command bus (I12, I18). | Trusting review. |
| Vitest runs every file isolated (`isolate: true`). | Module-level registries and stores are singletons that files register into at import time; sharing one process would leak registrations between suites. | `--no-isolate` for speed. |
| `tests/setup.ts` arms the provider plugin before every file. | Registrations live in `activate()` (disabling a plugin must disable it), so nothing registers at import; every suite that creates a generator needs the types armed the way the app arms them. | Each test importing the plugin by hand. |
| Tests live under `tests/` only; `test.include` and `tsconfig` are not widened. | One place to look; `scaffold.mjs` writes there; no co-located test can silently fail to run. | `src/**/*.test.ts`. |
| The six fingerprint digests are pinned as literals in both TypeScript and Rust; `tests/workerRustShapes.test.ts` greps the Rust `json!` literals against the zod schemas. | The worker's hash must equal the page's byte for byte, and the wire's shape must match on both sides — a drift on either side goes red instead of forking every Library id. | Trusting one implementation. |

### Running

| Decision | Why | What we rejected |
| --- | --- | --- |
| `isTauri` is computed once in `platform.ts` from `"__TAURI_INTERNALS__" in window`; every desktop-only feature feature-detects on it (I1). | One page for every mode; the browser build stays a first-class way to develop and test the UI. | A build-time flag and two bundles. |
| Browser mode's limits are named (session blob URLs, no scans, no workers, no gateway, no installed plugins, unencrypted secrets with a warning) and never crash. | Honest degradation beats a broken feature; the warning keeps a developer from mistaking the fallback for the keychain. | Hiding the features in the browser. |
| The splash is static HTML + inline CSS in `index.html`, with the same class names as `BootSplash.tsx`; the window opens maximized with a dark `backgroundColor`. | It must paint before the bundle exists — a JavaScript overlay paints after the 1.5 MB bundle; one look for both halves makes the handoff invisible; the dark background kills the white flash. | A JS-only overlay. |
| The Google Fonts link loads as `media="print"` and flips to `all` on load. | The first paint must not wait on the network; offline the system stack stands in. | A blocking stylesheet; bundling the fonts. |
| The release exe embeds `dist/` through `generate_context!()` and is a GUI program in release (`windows_subsystem = "windows"`). | One self-contained file, no web server, no loose files, no console window behind the app. | Serving the page from a folder. |
| The only bundle target is MSI. | One installer to test on Windows, the only platform the app targets. | NSIS, portable zips. |
| `BCV_AGENT_DISABLE` and `BCV_WORKER_DISABLE` are read by **Rust** at launch. | A way to run without a subsystem while debugging; the page never reads the environment (secrets live in the keychain, not env vars). | Settings the page reads from `import.meta.env`. |
| The Tauri bridges (`workerBridge`, `agentBridge`) and the document canvas builder load through dynamic `import()`. | The boot bundle stays small and browser mode never loads Tauri code. | Static imports in the command definitions. |
| The handbook and every in-repo plugin's docs are inlined into the bundle with `import.meta.glob(?raw, eager)`; the architecture guide stays out. | "Bundled with the app" means frozen at build time, no runtime fetch; the guide is developer-only and would double the bundle. | Fetching docs at run time; bundling the guide. |

### Workers and Python

| Decision | Why | What we rejected |
| --- | --- | --- |
| Workers are spawned **from Rust** by the supervisor with zero capability entries. | Capabilities gate page→Rust calls only; the page must stay unable to run programs (C23). | `tauri-plugin-shell` (a page-callable spawn). |
| `build-worker.mjs` asks `rustc -vV` for the host triple. | A hard-coded triple mis-names the binary on any other machine and fails `tauri build` with a bare `ENOENT`. | A constant. |
| The binary is looked for at the exe dir (plain name, then triple name); the `src-tauri/binaries/` candidate exists only in debug builds. | A release exe must never execute a program from outside its own folder — `../../binaries` from an installed exe points at a user-writable root. | Canonicalize-and-verify at run time (more code for the same guarantee). |
| The worker exits on stdin EOF. | A dying app leaves no orphan process, and `main()`'s run loop stays untouched. | A kill-on-exit hook in the shell. |
| A missing binary is an `unavailable` row with the fixing sentence; fingerprinting falls back to the page with the identical digest (I1). | The app must run on a fresh clone before anyone builds the worker; the fallback is the same function, so no id ever forks. | Refusing to start; a different in-page hash. |
| The Python interpreter is discovered by Rust from fixed roots (`python/.venv` beside the exe, in the resources, or the repo in debug) or `PYTHON_WORKER_EXE`; never `PATH`, never a path the page names. | The page must stay unable to run programs; a `PATH` python with unknown packages is not a worker. | A `python.interpreter` setting; `tauri-plugin-shell`. |
| The venv is **not** bundled; the script ships as a resource and the user runs `setup-python.mjs` once. | Torch and the model weights are gigabytes and hardware-specific (CPU / CUDA wheels); an installer cannot choose. | PyInstaller one-file; bundling a CPU venv. |
| `setup-python.mjs --cuda` uninstalls torch before installing the CUDA wheels. | pip treats `2.x+cpu` and `2.x+cu126` as the same version and would keep the CPU one. | Trusting `pip install`. |
| A generated clip is written once to `$APPDATA/python-models/` for the worker; a disk asset is read in place. | The worker needs a path; the store's bytes have none; writing once keeps re-runs cheap. | Streaming bytes over stdin. |

### Dependencies

| Decision | Why | What we rejected |
| --- | --- | --- |
| A new dependency is ask-first. | Bundle weight, supply-chain trust, one more thing vitest transforms. | Adding freely. |
| `@tauri-apps/plugin-fs` is pinned exactly. | Its JavaScript half must match the Rust crate `Cargo.lock` resolved. | A caret range. |
| `marked` is pinned exactly and only **lexes**; tokens become React elements. | Safe by construction with no sanitizer to trust; raw HTML renders as text. | `dangerouslySetInnerHTML` + a sanitizer. |
| Phosphor icons are imported per icon path, never the barrel. | The barrel re-exports every icon and cost vitest seconds of transform per importing file (a test timed out). | The barrel with a vitest alias. |
| Plugin sidebar icons resolve lucide names from a curated map. | The whole lucide namespace would drag every icon into the bundle. | `import * as icons`. |
| `fake-indexeddb` gives tests an IndexedDB under Node. | The real `idb` code runs unchanged in tests. | Mocking the storage layer. |
| Every database name is `broll-*` and listed in `APP_DATABASES`; plugin databases must be `broll-<pluginId>`. | A factory reset deletes them all and leaves nothing behind. | Databases found by scanning. |

### Data on disk

| Decision | Why | What we rejected |
| --- | --- | --- |
| Secrets live only in the keychain under `bcv/<pluginId>`; the IndexedDB fallback is `secure: false` and says so. | A secret must never ride an event, a log, a snapshot or an env var; the page never reads the environment. | Environment variables read by the page. |
| Installed plugins live under `$APPDATA/plugins/<id>/`, and `fs:allow-remove` is scoped to that folder alone. | The one delete permission is purpose-bound to the app folder; uninstall must not strand half-removed state. | An unscoped `**` remove grant. |
| Generated outputs (`dist/`, `target/`, `binaries/`, `gen/`, `.venv`) are git-ignored; the two lock files are committed. | Commit inputs and pins, never outputs — every machine rebuilds identical bits. | Committing `dist/`. |

## Rules that must hold

- **I1** — browser mode (`npm run dev`, `isTauri === false`) keeps working; kernel code is DOM-optional and Tauri-optional; desktop-only features feature-detect, never crash.
- **I2** — `npm run tauri dev` works: OS drop, the Import picker, asset-protocol playback.
- **I3** — `tsc --noEmit` passes and stays passing. **I4** — every vitest suite passes; assertions may move, never silently weaken.
- **I14** — the Docs Hub, the architecture guide and `.claude/skills/` reflect reality; the mirror is generated, never edited by hand.
- **C23** — the page must stay unable to run programs: workers are spawned from Rust, the interpreter is discovered by Rust, and the capability file never widens for convenience.
- `npm run check` before every commit; `npm run build` before ending a session; any commit touching `src-tauri/` runs `cargo check && cargo clippy -- -D warnings && cargo test` by hand.
- Vite never watches `src-tauri/`. Both ignore matchers stay.
- `src/kernel/` imports neither `@tauri-apps` nor `src/platform` — [tests/kernelImports.test.ts](../../tests/kernelImports.test.ts) reads the sources and fails on a violation; transports are injected.
- The page never reads the environment; `BCV_*` switches are read by Rust.
- The media worker's `hashFile` stays byte-identical to `fingerprintPath`; the pinned two-language fixtures are the gate.
- A new worker is a workspace member under `src-tauri/workers/` + a `bundle.externalBin` entry + a step in `build-worker.mjs` + a `WorkerSpec` row.
- A new colour is a token in `:root` and `DEFAULT_TOKENS`; the theme gate refuses a raw literal.
- Plugin docs are edited in `src/plugins/<id>/docs/`, never in `.claude/skills/`.
- Never run vitest with `--no-isolate`.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [package.json](../../package.json) | The npm scripts and every JavaScript dependency. |
| [package-lock.json](../../package-lock.json) | The exact installed versions (committed). |
| [vite.config.ts](../../vite.config.ts) | Dev server, watcher exclusions, `__APP_VERSION__`, the vitest block. |
| [tsconfig.json](../../tsconfig.json) | How `tsc` checks `src/` and `tests/`. |
| [index.html](../../index.html) | The one page: the static splash, the fonts, `#root`, the module script. |
| [src/main.tsx](../../src/main.tsx) | The boot file: global error listeners, `createRoot`, `<BrollCanvasApp/>`. |
| [src/BootSplash.tsx](../../src/BootSplash.tsx) | React's boot overlay, same class names as the static splash. |
| [src/globals.d.ts](../../src/globals.d.ts) | Declares `__APP_VERSION__`. |
| [src/platform/platform.ts](../../src/platform/platform.ts) | `isTauri`, `toMediaSrc`, the pickers and the OS drop listener — the desktop / browser seam. |
| [src/platform/workerBridge.ts](../../src/platform/workerBridge.ts), [agentBridge.ts](../../src/platform/agentBridge.ts) | The only files where worker and agent plumbing touch `@tauri-apps`; injected into the kernel. |
| [scripts/](../../scripts/verify.sh) | `verify.sh`, `build-worker.mjs`, `setup-python.mjs`, `check-theme-tokens.mjs` + its baseline, `sync-skills.mjs`, `scaffold.mjs`. |
| [.husky/pre-commit](../../.husky/pre-commit) | The hook: write the mirror, stage it, `npm run check`. |
| [tests/setup.ts](../../tests/setup.ts) | Arms the provider plugin before every suite. |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) | The contract: `build`, the window, security, `bundle` (MSI, `externalBin`, `resources`). |
| [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml), [Cargo.lock](../../src-tauri/Cargo.lock) | The workspace and the app crate's dependencies. |
| [src-tauri/build.rs](../../src-tauri/build.rs) | `tauri_build::build()` — schemas, the Windows resource. |
| [src-tauri/src/main.rs](../../src-tauri/src/main.rs) | The shell: plugins, the keychain commands, `.setup()` starting the gateway and the supervisor. |
| [src-tauri/src/supervisor.rs](../../src-tauri/src/supervisor.rs) | Worker discovery (`worker_candidates`, `python_roots`), spawning, heartbeats, restarts, metrics. |
| [src-tauri/src/gateway.rs](../../src-tauri/src/gateway.rs) | The localhost MCP gateway (chapter on agents). |
| [src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json) | The allow-list for the `main` window. |
| [src-tauri/workers/media-worker/](../../src-tauri/workers/media-worker/src/main.rs) | The Rust worker: NDJSON loop, `hashFile`, the pinned fixtures. |
| [src-tauri/python/worker/broll_worker.py](../../src-tauri/python/worker/broll_worker.py), [requirements.txt](../../src-tauri/python/requirements.txt) | The Python worker and its packages. |
| [src-tauri/icons/](../../src-tauri/icons) | The exe and installer icons. |
| `src-tauri/gen/schemas/`, `src-tauri/target/`, `src-tauri/binaries/`, `src-tauri/python/.venv/`, `dist/` | Generated; git-ignored. |
| [src/kernel/protocol/worker.ts](../../src/kernel/protocol/worker.ts) | The zod authority for the worker wire. |
| [src/plugins/docs-hub/sources.ts](../../src/plugins/docs-hub/sources.ts) | The build-time globs that inline the handbook and plugin docs. |
| [docs/handbook/workers.md](../handbook/workers.md) | The workers' reference page (rendered in the Docs tab). |
| [CLAUDE.md](../../CLAUDE.md) | The working agreements, including the gate rules. |

## Things that trip people up

- **Port 5173 is busy.** `npm run dev` fails on purpose (`strictPort`); without it `tauri dev` would wait on an empty port forever. Close the other dev server.
- **A type error in a test blocks the desktop build.** `tsconfig.json` includes `tests/` and `tauri build` starts with `npm run build`. Fix the test.
- **`vite.config.ts` is not type-checked** by the build — only `src/` and `tests/` are. Your editor is the only thing that will complain.
- **The commit was refused.** Read the hook's output: the first failing step names the problem. Fix it; never `--no-verify` and never `HUSKY=0`.
- **"NEW literal colours below :root".** You typed a hex value into `styles.css`. Make it a token in `:root` and `DEFAULT_TOKENS`, or, for a genuine one-off tint, run `check-theme-tokens.mjs --update` and justify it in `docs/handbook/theming.md`.
- **"sync-skills --check: mirror out of date".** You edited a plugin's `docs/` and ran `check` outside a commit. Run `node scripts/sync-skills.mjs`; the hook does it for you at commit time.
- **Workers say `unavailable`.** Run `node scripts/build-worker.mjs` once (the media worker) or `node scripts/setup-python.mjs` once (the Python worker) and restart the app. Neither binary nor venv is in git.
- **`tauri build` fails with a bare `ENOENT`.** `src-tauri/binaries/media-worker-<triple>.exe` is missing; `build-worker.mjs` makes it.
- **Three IndexedDB homes.** Dev mode, the installed release and Chrome each have their own origin and therefore their own databases. Canvases made in one do not appear in another.
- **`node_modules` behind the lock file.** After pulling a changed `package-lock.json`, run `npm install`.
- **Three copies of the version string** (`package.json`, `tauri.conf.json`, `Cargo.toml`). Nothing syncs them; bump all three.
- **The first `tauri dev` takes minutes** — cargo compiles every crate once. Later runs are incremental.
- **A debug exe keeps a console window** behind the app; the page's `console.log` goes to the WebView2 devtools, not to that console.
- **`--cuda` did nothing.** If `torch.cuda.is_available()` prints `False`, check the NVIDIA driver (`nvidia-smi`); the worker runs on the CPU until it sees a GPU.
- **Google Fonts are fetched at start.** Offline, the app draws in the system font — expected, not a bug.
- **Vitest hangs on an icon test.** Someone imported the Phosphor barrel. Import the icon by its path.
- **`verify.sh` from PowerShell fails.** It is Bash; run it from Git Bash (`bash scripts/verify.sh`).

## Terms for the glossary

- **Vite** — the dev server and bundler of the page; strips TypeScript types, never checks them.
- **`tsc --noEmit`** — the TypeScript compiler in check-only mode; the first step of `build` and `check`.
- **vitest** — the test runner; reads `vite.config.ts`, runs under Node with per-file isolation.
- **gate** — a check that must pass before a commit, a session end or a release (`check`, `build`, `verify.sh`).
- **ratchet** — the theme gate's baseline of one-off colour literals, which may only shrink.
- **pre-commit hook** — the husky script git runs before every commit: write the skills mirror, then `npm run check`.
- **skills mirror** — `.claude/skills/bcv-plugin-<id>/`, generated from `src/plugins/<id>/docs/`; never edited by hand.
- **Tauri CLI** — the `tauri` command that runs Vite and cargo in order and bundles the MSI.
- **`isTauri`** — the flag computed once in `platform.ts` from `window.__TAURI_INTERNALS__`; the desktop / browser seam.
- **browser mode** — `npm run dev` in Chrome: the same page with session-only files, no workers, no gateway, no installed plugins.
- **release build** — `npm run tauri build`: `dist/` embedded in a GUI exe, the worker binary beside it, packaged as an MSI.
- **cargo workspace** — `src-tauri/` as one lockfile and one gate for the app crate and the media worker.
- **worker binary** — `media-worker`, built by `build-worker.mjs` into `src-tauri/binaries/` and shipped through `bundle.externalBin`.
- **`externalBin`** — Tauri's config key for a program copied beside the app exe (Tauri calls it a sidecar; here *sidecar* means the Library's manifest file).
- **venv** — the Python environment at `src-tauri/python/.venv`, made by `setup-python.mjs`, discovered by Rust, never bundled.
- **`$APPDATA`** — Tauri's per-app data folder (`com.tavio.brollcanvas`): installed plugins, clips written for the Python worker.
- **origin** — scheme + host + port of the page; each mode's IndexedDB lives under its own origin.
- **`__APP_VERSION__`** — the `package.json` version injected by Vite as a global.
