# 2. Build, run and ship

## Purpose

B-Roll Canvas is two programs that ship as one. The first is a web page written in TypeScript and React: the canvas, the Studio, the Inspector, the stores, the media plane, the plugin host — everything the user sees and almost everything the app computes. The second is a small Rust program that opens a desktop window, puts Microsoft's WebView2 browser engine inside it and shows that page. The Rust side does only what a page cannot do by itself: play files straight from disk, open native dialogs, keep secrets in the OS keychain, run the localhost agent gateway, spawn the worker processes and hold the window's close until the last save has landed.

This chapter is about the machinery around those two programs: the tools that turn source into a running app, the scripts you type, the gates that refuse a bad commit, the canvas gate that measures whether the canvas is smooth, the three ways the app runs (desktop dev mode, the installed release build, plain browser mode), the worker binary and the Python environment that travel beside the app, every dependency and what it is for, and where the app's data lands on disk.

What we want from this machinery: the developer loop is fast (save a `.tsx` file and see it in the window within a second); nothing broken can be committed (a type error, a failing test, a raw colour literal or a stale docs mirror stops the commit); a claim that the canvas is smooth is a measured number on the release build, never an impression from the dev build; a release is one installer that carries the page, the shell and the worker binary; and the browser build keeps working with honest limits, so the UI can be developed and tested without Rust at all.

How we get there: Vite serves and bundles the page, `tsc` only checks the types, vitest runs the tests under plain Node, and `npm run check` chains them with two small gate scripts. Tauri's CLI runs Vite and cargo in the right order and embeds the built page into the exe. A husky pre-commit hook runs the gate before every commit; `scripts/verify.sh` adds the production build, the worker binary and the Rust gate at the end of a session. `scripts/perf/` is the canvas gate: a benchmark that drives a real browser over hundreds of seeded cards and judges the numbers against written thresholds, a click-level smoke, and a GPU-memory probe — all without a single npm dependency. The worker is a separate binary the Rust side spawns; the Python environment is made once by a script and discovered by Rust, never bundled.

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
| debug build / release build | cargo's two modes: fast to compile with checks kept, or optimised for speed and size. They land in `target/debug/` and `target/release/`. On the page side the same split is React's *development* bundle (what `tauri dev` and `npm run dev` serve: extra checks, StrictMode double renders, much slower) and its *production* bundle (what `vite build` writes and the installed app runs). |
| DEV / PROD badge | The debug HUD's (F8) `build` cell: which page bundle you are looking at. Smoothness is judged on PROD. |
| worker | A separate OS process the app spawns to do heavy work off the UI thread. Two exist: `media-worker` (Rust) and `python-worker` (Python). |
| external binary (`externalBin`) | A program Tauri copies next to the app exe when it bundles. Tauri's own word for it is *sidecar*; in this codebase *sidecar* means the Library's `.broll-library.json` file, so the docs say *worker binary*. |
| supervisor | The Rust module that spawns the workers, watches their heartbeats and restarts them (`src-tauri/src/supervisor.rs`). |
| NDJSON | Newline-delimited JSON: one JSON object per line. The worker wire. |
| venv | A Python *virtual environment*: a private folder with its own interpreter copy and packages. |
| pip | Python's package installer. |
| CUDA | NVIDIA's GPU compute platform. The CUDA build of torch runs Whisper about ten times faster than the CPU build. |
| husky | A tool that keeps git hooks inside the repo (`.husky/`) so they survive a clone. |
| git hook | A script git runs at a moment such as "before this commit". |
| gate | A check that must pass before something is allowed (a commit, a release, the end of a session, a claim that the canvas is smooth). |
| ratchet | A gate that may only tighten: the baseline of allowed one-off colour literals can shrink, never grow; the smoke's list of known failures can only lose rows. |
| CDP | The Chrome DevTools Protocol: the WebSocket API a script uses to drive Edge or Chrome — real mouse and keyboard input, screenshots, traces, the layer tree. |
| headless | A browser run with no visible window. On this machine headless Edge still composites on the GPU, so its numbers match a real window's. |
| bench | `scripts/perf/canvas-bench.mjs`: seeds canvases of 100 and 400 cards, moves around them the way a person does, and writes the numbers (frames per second, frame times, lag, counters) to `scripts/perf/out/<tag>.json`. |
| smoke | `scripts/perf/smoke.mjs`: clicks, drags and types through a small seeded canvas and checks what a person would notice (a ring, a moved card, a blank frame). |
| profile (gate) | A named list of rules in `scripts/perf/thresholds.json` (`A` is the release acceptance); `--assert <profile>` judges a run against it. |
| mode (bench) | How a run was made: `prod-headless-dpr1`, `prod-headless-dpr2`, `prod-headless-dpr2-nogpu`, `dev-headless-dpr1`. DPR is the device pixel ratio (2 ≈ a 4K screen at 200 %); `nogpu` is software raster, a WebView2 the GPU blocklist turned off. |
| baseline | A stored run the ratio rules compare with: `out/baseline-v2.json` is the canvas measured on the seed-v2 canvases before the canvas engine existed. |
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
 │  vite.config.ts   serve / bundle / test│   │  src-tauri/src/closing.rs  close handshake│
 │  tsconfig.json    how tsc checks       │   │  src-tauri/src/gateway.rs  MCP gateway    │
 │  package.json     scripts + JS deps    │   │  src-tauri/src/supervisor.rs  workers     │
 │  tests/**         vitest suites        │   │  src-tauri/workers/media-worker/  a crate │
 │  scripts/perf/**  the canvas gate      │   │  src-tauri/python/worker/  the Python one │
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

- **Node.js** runs the build tools and the canvas gate; **npm** installs the packages and runs the scripts.
- **Vite** serves the page in dev with HMR and bundles it into `dist/` for release. It strips TypeScript types; it never checks them.
- **TypeScript (`tsc`)** checks the types of everything under `src/` and `tests/` and writes nothing.
- **React** draws the UI; **React Dom** mounts it on `<div id="root">`.
- **React Flow** is the canvas: nodes, edges, the viewport, box selection, culling.
- **zustand** holds the app's state in small stores components subscribe to.
- **zod** validates every command's parameters, every manifest and every wire message at run time.
- **vitest** runs the suites under `tests/` in plain Node.
- **Tauri CLI** orchestrates: `tauri dev` starts Vite then cargo; `tauri build` runs the production build, cargo in release mode, then the installer.
- **cargo** compiles the shell and the media worker (one workspace); **rustup** installs it; the **MSVC build tools** link the exe.
- **WebView2** renders the page inside the window; **WiX** (downloaded by the Tauri CLI on first use) makes the MSI.
- **Edge** (or Chrome) is driven over CDP by the canvas gate, with a throwaway profile.
- **husky** installs the pre-commit hook; **Git Bash** runs it and `verify.sh`.
- **Python 3.9+ / pip / venv** make the environment for the Python worker.

### The npm scripts

Every script lives in [package.json](../../package.json).

| Script | Command | What it does | Who runs it |
| --- | --- | --- | --- |
| `npm run dev` | `vite` | Starts the dev server on port 5173 with HMR. Browser mode. | You; the Tauri CLI through `beforeDevCommand`. |
| `npm run build` | `tsc --noEmit && vite build` | Type-checks `src/` and `tests/`, then bundles the page into `dist/`. The `&&` means the bundle only happens when the check passes. | You (before ending a session); the Tauri CLI through `beforeBuildCommand`. |
| `npm run preview` | `vite preview` | Serves an existing `dist/` on a local port, so you can look at the production bundle in a browser. | Manual only (the bench uses it with `--prod`). |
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
| [scripts/perf/canvas-bench.mjs](../../scripts/perf/canvas-bench.mjs) | The canvas benchmark; `--prod --assert <profile>` measures the release build and judges it (exit 1 on a miss); `--check <file> --assert <profile>` re-judges a stored run. |
| [scripts/perf/smoke.mjs](../../scripts/perf/smoke.mjs) | The click-level smoke (about 85 s); exit 0 = every required check passed. |
| [scripts/perf/zoom-glitch.mjs](../../scripts/perf/zoom-glitch.mjs) | The GPU-memory probe for long zoom gestures (about 3 min); the tile manager's out-of-memory signals must stay at 0. |
| [scripts/perf/grade-fps.mjs](../../scripts/perf/grade-fps.mjs) | The grading frame-rate bench (about 40 s): a graded clip plays in the Inspector of the release build for 10 s; writes `out/grade-fps-<date>.json`; `--assert` needs the page rate ≥ 0.95 × the refresh rate, ≥ 0.98 graded draws per presented video frame and the video's expected frames presented. |

### The gates

A *gate* is a check that must pass before something is allowed. There are four levels.

**`npm run check` — before every commit.** Four steps, in order; the first failure stops the chain.

| Step | What it proves | What makes it fail |
| --- | --- | --- |
| `tsc --noEmit` | Every file under `src/` and `tests/` type-checks. | A type error anywhere — including in a test. |
| `vitest run` | Every suite under `tests/` passes. Vitest runs in Node: kernel code never touches the DOM or Tauri directly, so it needs no browser. The suites include the grep gates (no whole-graph selector, no key listener outside the router, no status word in node data, every canvas load / save on the lane) and `tests/perfGate.test.ts`, which pins the canvas gate's judge and thresholds. | A failing assertion; a suite that imports the DOM. |
| `check-theme-tokens.mjs` | The stylesheet is honest: `DEFAULT_TOKENS` in [themes.ts](../../src/theme/themes.ts) equals the `:root` block of [styles.css](../../src/styles.css) name for name and value for value; no raw colour literal below `:root` beyond the pinned baseline ([theme-literals.baseline.txt](../../scripts/theme-literals.baseline.txt)); no raw `ui-monospace` stack; every fallback-less `var(--x)` names a token that exists. | A new hex / `rgb()` / `hsl()` literal; a token that differs between CSS and TS; a misspelled `var(--x)` (which silently voids the whole declaration). |
| `sync-skills.mjs --check` | `.claude/skills/bcv-plugin-<id>/` mirrors `src/plugins/<id>/docs/` byte for byte. | A plugin doc edited without re-running the writer (the hook does it); an orphaned mirror. |

**`npm run build` — before ending a session.** The same type check, then the real production bundle. It exists as its own gate because the bundle can fail where the type check passes (a dynamic `import()` of a missing file, a CSS import, a module worker or an asset the bundler cannot resolve).

**`scripts/verify.sh` — the full gate.** Bash, run from Git Bash. In order: `npm run check`, `npm run build`, `node scripts/build-worker.mjs`, then in `src-tauri/`: `cargo check --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`; then two greps — a vocabulary gate (retired product names must stay at zero hits in `src/`, `README.md` and the whole architecture guide) and the doorway gate (no `.tsx` file outside `src/commands/` calls a doorway function such as `ingestFiles(` directly — UI dispatches commands; [tests/commandGate.test.ts](../../tests/commandGate.test.ts) holds the full list).

**The canvas gate — before claiming the canvas is smooth or unbroken.** A change that touches the canvas runs `node scripts/perf/smoke.mjs` (exit 0 required); a performance claim runs the bench on the release build with `--assert` against a profile. They need a browser and minutes, so they are run by hand, never by the hook. The next section explains them.

**The Rust gate by hand.** The pre-commit hook is JavaScript-only, because a cargo build per commit takes minutes. Any commit that touches `src-tauri/` therefore runs `cargo check && cargo clippy -- -D warnings && cargo test` by hand (or `verify.sh`, which runs them for the whole workspace). While the installed or dev app is running, Windows locks files under `src-tauri/target/`; run cargo with another `CARGO_TARGET_DIR` (or close the app) instead of skipping the gate.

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

### The canvas gate (`scripts/perf/`)

The canvas must hold the display's refresh rate with hundreds of cards, show no blank frame when a hover video starts and open in a fraction of a second. A unit test cannot see a frame, so the gate drives a real browser. Its manual is [scripts/perf/README.md](../../scripts/perf/README.md); this section is the overview.

**Three scripts, one harness.**

| Script | The question it answers | Own port |
| --- | --- | --- |
| `canvas-bench.mjs` | How fast is the canvas? Seeds `bench-100` and `bench-400` (plus a wide-grid copy of each), runs about twenty scenarios (pans fresh / repeated / after idle / after the window was hidden, a pinch zoom across the LOD threshold, two zoom sweeps, a hover, a drag, a tab round trip, zoomed-out and fit-all pans, a cold and a warm open, the thumbnail back-fill) and writes every number to `out/<tag>.json`. | 5199 |
| `smoke.mjs` | Does the canvas still work the way a person expects? Seeds 32 cards (the smallest seed that holds every node type) and checks the ring around a selected card, box select, drag + undo, connect, delete, hover, Space-pan with the strip open, the cursor tools, card boxes and ports, Inspector and sequence playback without per-frame store writes, Shift-click, right-click menus, note attach, drops on the strip and on a sequence card, the save scheduler, the hidden canvas tab, the key router's surfaces and modals, status, a Run, and the one-layer moving hint. | 5198 |
| `zoom-glitch.mjs` | Does a long zoom gesture exhaust the GPU? Opens the 400-card canvas with the panels open, zooms deep in, then sweeps deep → far → deep without a pause while it screencasts every frame (how much of the Inspector and the top bar is black), samples the zoom per frame, and counts Chromium's tile-manager out-of-memory signals. | 5197 |
| `shift-probe.mjs` | Does Shift + click keep the selection the way a hand clicks? Opens a 100-card canvas and Shift-clicks cards perfectly still, with 2 px of movement between the press and the release, and on a card inside the dashed group box; every case must keep the selection. Port 5196. |

`harness.mjs` is what they share: its own Vite server per port with its own dependency cache (`.vite-cache/`, `.vite-cache-smoke/`), a throwaway Edge profile in the OS temp folder, real CDP mouse and keyboard input, the media files, the seed. It refuses a port that already serves something and never touches 5173, so your `npm run dev` / `tauri dev` and your real data are never involved. Everything a script starts, it stops. It needs Node 22+ (the global `WebSocket` and `fetch`), Edge or Chrome, and nothing from npm: `cdp.mjs` is a tiny DevTools client.

**What gets seeded (seed v2).** Every node type, in bands so any view shows every kind: generated results in batches of four beside their generators (some image batches piled), imported videos and images, a text label under every generator, a reference picture wired into every generator, a sequence card with its timeline, an Audio card, a Transcribe card, a Captions card, an audio asset, and a card whose plugin is gone (the I20 placeholder). Every card has its own 1280 px poster and its 480 px thumbnail, like a canvas whose thumbnails were already made. In dev the seed calls the app's own modules; with `--prod` the bench seeds through the dev server, then builds the bundle and serves it with `vite preview` on the same origin, so the production app finds the seeded project.

**What gets measured.** Per scenario: frames per second (the ceiling is the display rate, 165 Hz on the reference laptop), p50 / p95 / max frame time, frames over 50 ms, long tasks, *lag* (how long the canvas kept moving after the last input — near 0 means it follows the fingers), and every app counter. The counters are declared once in `COUNTERS` ([perf.ts](../../src/debug/perf.ts)): `storeUpdates`, `hubEvents`, `saves`, `indexBuilds`, `patchFlushes`, `contentRevs`, `posterReads`, `rfDimensionChanges`, `termNotifies`, `mediaQueued`. The page exposes their running totals as the frozen, read-only `window.__bcvPerf`, installed at module load in every build, so the bench reads them on the production bundle without importing any app module. The HUD, `debug.perf` and the bench iterate the same list.

**The judge.** `assert.mjs` is pure: a run plus a profile in, verdicts out. A profile in [thresholds.json](../../scripts/perf/thresholds.json) is a list of rules — a metric of some scenarios, for some modes and sizes, against an absolute `min` / `max`, or a factor of another file (`ratioOf: "baseline-v2"`, same mode), of another scenario of the same run (`ratioOfScenario`) or of another metric of the same row (`ratioOfMetric`). A profile may `include` others. A scenario or a metric the run lacks FAILS, and a profile that checked nothing fails too: a gate that cannot read its number must never pass.

**The release acceptance (profile `A`).** `A` is the renderer rules (pans ≥ 150 fps, ≥ 155 at 100 cards, p95 ≤ 7 ms, lag ≤ 20 ms, no long task; zoom and sweeps ≥ 145 fps with no frame over 25 ms; zoomed-out pans ≥ 145 fps; fit-all ≥ 135 fps with p95 ≤ 13 ms; cold open ≤ 350 ms, warm ≤ 150 ms; no hover blank frame; drag p95 ≤ 8 ms; a live generator or a playing Inspector ≥ 145 fps; software raster at DPR 2 ≥ 55 fps; dev fit-all ≥ 95 fps with no task over 100 ms) plus the one-write open (warm ≤ 100 ms, cold ≤ 300 ms, no poster read and no save after an open), the Inspector clock (≤ 2 store writes a second while it plays) and the hidden tab (the return re-measures nothing). It is judged on [out/release.json](../../scripts/perf/out/release.json): the four modes at 100 and 400 cards. `node scripts/perf/canvas-bench.mjs --check scripts/perf/out/release.json --assert A` passes — 188 checks, 3 of them by the profile's two ACCEPTED exceptions:

| Exception | Scope | Accepted | Why |
| --- | --- | --- | --- |
| `software-raster-full-pane-pan` | `prod-headless-dpr2-nogpu`, 100 and 400 cards, `g_pan_z035_full` fps | ≥ 25 (rule ≥ 55; measured 26.3 / 28.3) | Software raster only — a WebView2 that fell back to software drawing; the owner's machine composites on its GPU (148-158 fps there). The dot grid alone holds that pane near 27 fps; hiding it was a visible change for 43-46 fps that still misses, and the one structural lever (a composited layer) makes software compositing slower. Every other software-raster scenario holds 55-60 fps. |
| `first-ever-cold-open` | `prod-headless-dpr1`, 100 cards, `e_open_cold` paintedMs | ≤ 450 and `mountedMs` ≤ 100 (rule ≤ 350; measured 408, re-samples 260 / 304 / 408) | The browser profile's first-ever canvas open is the release run's first scenario: GPU first-draw frames of 120-133 ms with no script (shader compiles on a fresh profile). The mount is steady at 80-88 ms; the 400-card cold open paints in 130 ms. |

An exception names the rule it relaxes, the exact modes, sizes and scenarios, its own accepted limit, optional `requires` (other metrics of the same row that must still hold) and its `why`. A result inside it prints `acc` with the exception's id; beyond it, the result still fails; everywhere else the rule is unchanged. Only profile `A` carries exceptions and none loosens a frame-rate rule of a GPU mode — [tests/perfGate.test.ts](../../tests/perfGate.test.ts) pins both, and also that every rule reads a number `baseline-v2.json` and `release.json` actually recorded.

**The references.** `out/baseline-v2.json` is the canvas before the engine existed, measured on seed v2 in the four modes at 100 and 400 cards; ratio rules read it by exact mode name. `out/release.json` is the acceptance run. They (and the first bench's `baseline.json`, its reproduction `repro-seed1.json`, and three diagnosis runs) are the only committed results; every other `out/*.json` — a change's own run, a re-run, an experiment, the default tag `last` — stays untracked by `scripts/perf/.gitignore`.

**The smoke's ratchet.** `EXPECTED_FAIL` in `smoke.mjs` lists the checks the code is known to fail, each with its reason; they print `EXPECTED-FAIL` and do not fail the run. A listed check that PASSES fails the run (`UNEXPECTED-PASS`), so the change that fixes it must delete its row and the check becomes required. A row that matches no check is `STALE` and fails too, so a renamed subject cannot drop out silently. The table is empty: every check is required. Results go to `out/smoke.json`; on a failure the pictures go to `out/shots/`.

Before / after numbers on the reference laptop (release build, 400 cards, DPR 1; "before" is `baseline-v2.json`, "after" is `release.json`):

| Scenario | Before | After |
| --- | --- | --- |
| pan, fresh | 22.5 fps, lag 3125 ms | 165 fps, lag 1 ms |
| pan after a zoom | 9.5 fps, lag 7189 ms | 165 fps, lag 3 ms |
| pinch zoom | 13.3 fps | 164.5 fps |
| full pane at zoom 0.35 (~130 cards in view) | 6.7 fps | 153.3 fps |
| drag | 22.1 fps, p95 248 ms | 164.1 fps, p95 6.4 ms |
| hover a generated video | 7 blank frames | 0 |
| cold open (painted) | 7251 ms | 130 ms |
| warm open (painted) | 913 ms | 60 ms |

### Judging smoothness on a release build

React's development bundle runs extra checks and renders every component twice under StrictMode, and every card that culling mounts as it scrolls into view pays that cost; on a populated canvas it is much slower than the installed app (measured at 400 cards: fit-all pan 126 fps in dev against 158 fps in the release build; the full-pane pan at zoom 0.35, 111 against 153). So:

1. Build the release: `npm run tauri build`. Run `src-tauri/target/release/broll-canvas.exe` directly, or install the MSI under `target/release/bundle/msi/`. The release origin has its own database (see "Three ways to run"), so open or make a canvas there.
2. Press **F8**. The HUD's `build` cell must say **PROD** (green); DEV (amber) means you are looking at the development bundle.
3. Read the frame-time graph and the `busy` cell (heartbeat lateness) before guessing: a late heartbeat means the main thread is busy (script), an on-time heartbeat with dropped frames means the GPU is the bottleneck.
4. For a number you can compare, run the bench with `--prod` on an otherwise idle machine (no parallel builds, tests or other benches) and `--assert` the profile.

Life of judging a canvas change:

```text
 npm run check                                   the unit and grep gates (types, tests, theme, mirror)
 node scripts/perf/smoke.mjs                     ~85 s, exit 0 required (every row required)
 node scripts/perf/canvas-bench.mjs --prod --tag my-change --assert A
   ├ harness: own Vite on 5199, throwaway Edge profile, seed v2 through the dev server
   ├ vite build + vite preview on the same origin   (the production bundle)
   ├ for N in 100, 400: the scenarios, then (largest N) the profile pass and the back-fill
   ├ out/my-change.json written (untracked)
   └ assert.mjs: every rule of A against the run (+ baseline-v2 for ratio rules)
        pass → exit 0     a miss → exit 1 with the rule, the value and the limit
 node scripts/perf/zoom-glitch.mjs --dpr 2       when the change touches zoom or compositing:
                                                 out-of-memory signals must read 0
```

### Three ways to run

| Mode | Command | What runs | Data lives in |
| --- | --- | --- | --- |
| Desktop dev | `npm run tauri dev` | Vite on 5173 + a debug `broll-canvas.exe` whose window loads `http://localhost:5173`. HMR works inside the window. Rust edits recompile and relaunch. The page is React's development bundle (HUD: DEV). | The WebView2 profile, origin `http://localhost:5173`. |
| Release | `npm run tauri build`, then the exe or the MSI | A release exe with `dist/` embedded; the window loads Tauri's internal origin. No Vite, no Node. The page is the production bundle (HUD: PROD). | The WebView2 profile, Tauri's release origin — a **different** database from dev mode. |
| Browser | `npm run dev`, open `http://localhost:5173` in Chrome | Vite only. `isTauri` is `false`. | Chrome's own profile — a third, separate database. |

**What browser mode cannot do.** Every one of these is a feature-detect on `isTauri`; none of them crashes (I1):

- Real file paths: a dropped or picked file becomes a session-only `blob:` URL (`ephemeral: true`, the "session" badge) and is gone on reload. The Import button opens an `<input type="file">` instead of the native dialog.
- Disk playback through the asset protocol; the Library cannot scan a directory or write its `.broll-library.json` sidecar; exports go to the browser's Downloads folder instead of a picked folder; a canvas exported as JSON downloads instead of saving to a chosen path.
- Workers: there is no supervisor, so `worker.kill` answers `NOT_AVAILABLE` ("Workers need the desktop app"), the Library's fingerprinting runs in the page — the same digest, slower — and a disk file's waveform waits until it is inspected once.
- The agent gateway: [agent/wiring.ts](../../src/agent/wiring.ts) returns at once when `isTauri` is false.
- Installed plugins: [installedWiring.ts](../../src/plugins/installedWiring.ts) passes `fs: null`, so nothing is discovered under `$APPDATA/plugins/`.
- The keychain: secrets fall to the IndexedDB store in [secrets.ts](../../src/kernel/services/secrets.ts), marked `secure: false`, and every secret field shows a "stored unencrypted — dev mode" warning.
- The close handshake: `onAppCloseRequested` is a no-op; `pagehide` and `visibilitychange` flush the save instead.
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
4. The CLI polls `devUrl` until Vite answers, then runs cargo in debug mode inside `src-tauri/`. cargo first runs [build.rs](../../src-tauri/build.rs) (`tauri_build::build()`), which validates `tauri.conf.json` and the capability file, writes `src-tauri/gen/schemas/`, and on Windows compiles a resource file with the icon and version. Then it compiles [main.rs](../../src-tauri/src/main.rs) and its modules with the crates in [Cargo.toml](../../src-tauri/Cargo.toml). The first compile takes minutes; later ones are incremental.
5. cargo starts `target/debug/broll-canvas.exe`. `main()` mounts the dialog and fs plugins, starts the gateway and the supervisor in `.setup()`, hooks the main window's close (`closing::on_window_event`), registers the IPC commands, and runs the Tauri event loop. The window opens maximized with the dark `backgroundColor` from the config, and loads `devUrl`.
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
2. `vite build` reads [index.html](../../index.html) as the entry, follows `/src/main.tsx` and every import, transpiles, bundles, minifies and writes `dist/`: an `index.html` whose tags point at `assets/index-<hash>.js` and `assets/index-<hash>.css`, one chunk per dynamic `import()` that the bundler split out (the Tauri bridges — `workerBridge`, `agentBridge` — and the document canvas builder), and the thumbnail encoder's module worker (`thumb.worker.ts`, started with `new Worker(new URL(...), { type: "module" })`). The hashes change with the content, so no browser ever caches a stale file. The Docs Hub's handbook is inside that JavaScript: [docs-hub/sources.ts](../../src/plugins/docs-hub/sources.ts) imports `docs/handbook/**/*.md` and every in-repo plugin's `docs/` with `import.meta.glob(..., { query: "?raw", eager: true })`, so the text is frozen into the bundle at build time and needs no server.
3. cargo builds the workspace in release mode. `tauri::generate_context!()` in `main.rs` reads `frontendDist` and compiles every file of `dist/` into the binary as data. The `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` line takes effect: the release exe is a GUI program with no console window behind it.
4. The bundle step needs `src-tauri/binaries/media-worker-<triple>.exe` to exist — `bundle.externalBin` names `binaries/media-worker` and Tauri appends the host triple and extension itself. A missing file fails `tauri build` outright; `node scripts/build-worker.mjs` makes it.
5. WiX writes the MSI under `src-tauri/target/release/bundle/msi/`. The MSI installs the WebView2 runtime when the machine lacks it (Tauri's default).

The installed app serves its page from Tauri's internal origin, so its IndexedDB is a different database from the dev one. Nothing syncs them.

### Life of a page load

The same in every mode.

1. The engine parses [index.html](../../index.html). The `<head>` holds a `<style>` block and a `<div id="splash" class="boot">` that paint **before a single byte of the bundle arrives**: the window is never white. The colours are the Graphite theme's defaults written out by hand, because `index.html` cannot read CSS variables that do not exist yet. [BootSplash.tsx](../../src/BootSplash.tsx), React's own boot overlay, uses the same class names, so the handoff from the static splash to the live one is invisible. The Google Fonts stylesheet loads with `media="print"` and flips to `all` on load, so the fonts never block the first paint; until they arrive the splash uses the system font stack.
2. `<script type="module" src="/src/main.tsx">` asks for a TypeScript file. In dev, Vite transpiles it on request; in a build, the tag already points at the hashed bundle.
3. [main.tsx](../../src/main.tsx) imports React Flow's stylesheet and `styles.css`, logs `[boot] main.tsx <ms>`, installs two global listeners (`error`, `unhandledrejection`) so a crash while loading is never silent, imports `BrollCanvasApp` and renders it into `#root` inside `StrictMode`.
4. Importing `BrollCanvasApp` installs, at module load and before React mounts, the log bridge, the core key surfaces and the key router, the zoom guard and the media jobs. Then `BrollCanvasApp` boots the kernel ([chapter 1](01-the-big-picture.md) walks the boot, [chapter 5](05-state-controller-and-storage.md) owns `initApp`); the boot steps report into the splash until the first canvas is ready.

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

The second worker is a Python script, [broll_worker.py](../../src-tauri/python/worker/broll_worker.py), speaking the same NDJSON to the same supervisor. It runs Whisper (word-level transcription through `faster-whisper`), Demucs (vocal separation) and the waveform of a disk file (the `peaks` kind), with PyAV decoding a video's audio directly so no ffmpeg is needed on the machine. It runs its tasks on two lanes, so a waveform never waits behind a transcription ([chapter 3](03-the-desktop-shell.md)). The packages are in [requirements.txt](../../src-tauri/python/requirements.txt).

The interpreter is **discovered by Rust**, never named by the page and never taken from `PATH` — `python_roots` in `supervisor.rs`:

```text
 roots, in order:  <exe dir>  ·  <resource dir>  ·  <exe dir>/../..  (DEBUG builds only = the repo's src-tauri/)
 interpreter:      <root>/python/.venv/Scripts/python.exe   (first one that exists)
 else:             the file PYTHON_WORKER_EXE points at
 else:             the python-worker row is `unavailable` with "run scripts/setup-python.mjs once"
```

A bare `python` on `PATH` is an unknown interpreter with unknown packages — not a worker.

[scripts/setup-python.mjs](../../scripts/setup-python.mjs) makes the venv: it finds a Python 3.9+ (`py -3`, then `python`), creates `src-tauri/python/.venv`, upgrades pip, installs the requirements, and checks that `faster_whisper`, `demucs` and `torch` import. Last, it links the venv into the repo's release folder (`src-tauri/target/release/python/.venv`, a *junction* on Windows: a folder entry that points at another folder, so the same files appear in both places with nothing copied), because a release build looks only beside its own exe. `--cuda` installs the CUDA 13 torch wheels first (the generation `onnxruntime-gpu` is built for — one cuDNN per process; `--cuda=cu130` for a newer index) **after uninstalling any CPU torch**, because pip treats `2.x+cpu` and `2.x+cu126` as the same version and would keep the CPU one. The first transcription downloads the Whisper weights into the HuggingFace cache (about 3 GB for `large-v3`); Demucs downloads its model on first use.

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
| `test.globals: true` | `describe`, `it` and `expect` need no import. | Short suites; `tsconfig` declares the globals through `vitest/globals`. |
| `test.include: ["tests/**/*.test.ts"]` | Only `tests/` holds tests. | One place to look; `scaffold.mjs` writes there. |
| `test.setupFiles: ["tests/setup.ts"]` | Arms the provider plugin's node types before every file, as `activate()` does in the app. | Registrations live in `activate()`, never at module evaluation; every suite that creates a generator needs them. |
| `test.isolate: true` | Each test file runs in its own worker. | Module-level registries (node types, inspector sections, key surfaces, the stores, the graph index) are singletons files register into at import time — sharing them across files would leak state. Never run with `--no-isolate`. |

`scripts/perf/vite.perf.config.mjs` is the gate's own variant: the same config plus the gate's port (5199, or `BCV_PERF_PORT`; 5173 is refused), its own dependency cache, no HMR and no file watcher, so an edit made while a bench runs never reloads the page mid-measurement.

**[tsconfig.json](../../tsconfig.json)** — how `tsc` checks. `target`/`lib` ES2022 + DOM; `module: ESNext` with `moduleResolution: "bundler"` (resolve imports the way Vite does); `jsx: "react-jsx"` (no `import React` needed); `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`; `resolveJsonModule`; `skipLibCheck` (do not re-check `node_modules` types); `noEmit`; `types: ["vite/client", "vitest/globals"]`; `include: ["src", "tests"]` — not `vite.config.ts`, not `src-tauri/`, not `scripts/`. There is no `@types/node`: a test that reads a repo file uses `readFileSync` from `node:fs`, typed by the one-function declaration [tests/node-fs.d.ts](../../tests/node-fs.d.ts), or Vite's `import.meta.glob(..., { query: "?raw" })`; the perf judge's types come from [scripts/perf/assert.d.mts](../../scripts/perf/assert.d.mts), so vitest can import `assert.mjs` without `allowJs`.

**[index.html](../../index.html)** — the one page: the static splash (above), the non-blocking font link, `<div id="root">`, the module script. An empty inline icon (`href="data:,"`) stops the browser from requesting `/favicon.ico`; the window's icon comes from `src-tauri/icons/`. `public/` exists and is empty.

**[src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json)** — the contract. `productName`, `version`, `identifier: "com.tavio.brollcanvas"` (names the data folder and the MSI's upgrade identity). The `build` section: `beforeDevCommand`, `devUrl`, `beforeBuildCommand`, `frontendDist: "../dist"`. The `app.windows[0]` entry: title, `1500×940`, `maximized: true`, `backgroundColor: "#121212"` (the splash's colour, so no white flash before the page paints), `dragDropEnabled` (real file paths on drop) and `zoomHotkeysEnabled` ([chapter 3](03-the-desktop-shell.md) explains both). `security.csp: null` and `assetProtocol.scope: ["**"]` (the page may load any file on disk through the asset protocol). The `bundle` section: `active`, `targets: ["msi"]`, `externalBin: ["binaries/media-worker"]`, `icon`, `resources: ["python/worker/*"]`.

**[src-tauri/Cargo.toml](../../src-tauri/Cargo.toml)** — a `[workspace]` with `members = ["workers/media-worker"]`, then the app crate. Its dependencies, and why each exists: `tauri` with `protocol-asset` (powers `convertFileSrc`); `tauri-plugin-dialog`, `tauri-plugin-fs` (native dialogs, disk access — their npm halves must match); `serde` / `serde_json` (IPC payloads); `keyring` with `windows-native` (**required** — without a platform feature, keyring 3 is a mock that persists nothing); `axum` (the MCP gateway's HTTP server, the one crate added for it); `tokio` with `process` (the supervisor spawns through `tokio::process`); `uuid` (request ids); `sysinfo` pinned exactly at `=0.39.6` with default features off and only `system` (worker CPU / RSS at 1 Hz; a pre-1.0 crate whose API renames across minor versions). The worker crate needs only `serde`, `serde_json` and `sha2`.

**[src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json)** — the allow-list for the `main` window: `core:default` (which includes listening to Tauri events — the close handshake's `app://close-requested`), `core:webview:allow-set-webview-zoom` (the interface scale), `dialog:default`, and the fs permissions the Library and the exporters need, scoped `**`; `fs:allow-remove` is the one narrow grant, scoped to `$APPDATA/plugins/*` and `$APPDATA/plugins/**` so uninstalling a plugin can delete its folder and nothing else. Worker spawning and the close handshake need **no** entry: capabilities gate page→Rust plugin calls, the supervisor spawns from Rust, and `app_close_ready` is one of the app's own commands.

### Every dependency

Runtime dependencies (they ship in the bundle):

| Package | What it is | What it is for here |
| --- | --- | --- |
| `@phosphor-icons/react` | An icon set. | The chrome's icons (the shell bar, tabs, panels, card headers). Imported **per icon path** (`@phosphor-icons/react/dist/csr/<Name>`), never the barrel. |
| `@tauri-apps/api` | Tauri's JavaScript side: `invoke`, `convertFileSrc`, `getCurrentWebview`, `listen`. | The three bridge files under `src/platform/` and the few Tauri-only modules. |
| `@tauri-apps/plugin-dialog` | The native open / save dialog. | Import media, pick a Library folder, save a canvas JSON. |
| `@tauri-apps/plugin-fs` (pinned exactly) | Disk access: `readDir`, `stat`, `open` + seek, `readFile`, `writeFile`, `copyFile`, `remove`. | Library scans and fingerprints, sidecar files, exports, installed plugins. Pinned because its Rust half must match. |
| `@xyflow/react` | React Flow. | The canvas. The canvas engine leans on three of its behaviours: a node adopted with a declared `measured` box and declared handles needs no measure (pinned by `tests/nodeGeometry.load.test.ts`); the node wrapper takes the node's width and height inline; its ResizeObserver re-reads a card as it mounts and keeps the handles it finds in the DOM (why every handle an edge uses is mounted). Re-check all three on any upgrade. |
| `fflate` (pinned exactly) | A tiny zip library. | A `.docx` is a zip of XML (the Documents tab); a plugin bundle is a zip. |
| `gsap` (pinned exactly) | A tween (animation) library. | Menus and the Prompts gallery move smoothly. |
| `idb` | A promise wrapper over IndexedDB. | Every `broll-*` database. |
| `lucide-react` | An icon set. | The long tail of icons; plugin sidebar icons resolve from a curated name map so the whole set never enters the bundle. |
| `marked` (pinned exactly) | A Markdown parser. | The Docs Hub **lexes** with it and walks the tokens into React elements; raw HTML renders as visible text. Never `innerHTML`. |
| `react`, `react-dom` | The UI library and its browser renderer. | Everything. |
| `zod` | Run-time schemas. | Command params and results, manifests, the node UI contract, settings, the worker wire, the canvas JSON. |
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

The canvas gate adds nothing to this list. A new dependency is **ask-first**: each one is bundle weight, a supply-chain trust decision and one more thing vitest must transform.

### Where the data lives on disk

```text
 %LOCALAPPDATA%\com.tavio.brollcanvas\EBWebView\      the WebView2 profile
   └─ Default\IndexedDB\<origin>.indexeddb.leveldb     every broll-* database of that origin
   │    (inside broll-canvas, the blob store "posters": posters, clips, the 480 px
   │     thumb:<key> pictures and the 2.5 KB peaks:<key> waveform records)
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
                                                       scripts/perf/.vite-cache*/  scripts/perf/out/
                                                       (except the committed reference results)
```

The browser keeps one set of databases per *origin*, so dev mode (`http://localhost:5173`), the installed release (Tauri's internal origin) and Chrome (its own profile) are three separate stores; the canvas gate's throwaway profiles are a fourth, deleted after each run. Every database name starts with `broll-` and is listed in [databases.ts](../../src/kernel/services/databases.ts) (plugin databases join through `ctx.databases.open`, whose names must start with `broll-<pluginId>`), so a factory reset can delete all of them and leave nothing behind. Media bytes are written once into the blob store inside `broll-canvas`; disk files are never copied — the Library is a catalog, and a card points at the path. Derived records (thumbnails, waveforms) are never collected; a factory reset clears them.

## Decisions

### The toolchain

| Decision | Why | What we rejected |
| --- | --- | --- |
| The app is a web page plus a thin Rust shell; the page holds the logic, Rust holds the window, the asset protocol, dialogs, the keychain, the gateway, the supervisor and the close handshake. | The page is one mountable component that tests and the browser build can run without Rust; logic in Rust would not move with it. | Media logic in Rust (faster, but a second codebase and no browser mode). |
| `npm run build` is `tsc --noEmit && vite build`: the compiler only checks, the bundler only strips. | esbuild cannot type-check and `tsc` is too slow to run on every save; together they give speed in dev and safety at build. | A type-checking dev server (slow saves). |
| Vite listens on 5173 with `strictPort: true`. | `devUrl` in `tauri.conf.json` is hard-coded; a silent move to 5174 would leave the window waiting on an empty port. | Letting Vite pick a free port. |
| Vite never watches `src-tauri/`, with a glob **and** a function matcher. | cargo locks DLLs in `target/` mid-compile; the watcher dies with `EBUSY` and kills the whole dev command. Glob ignores are flaky on chokidar v4 / Node 24 on Windows. | One glob only. |
| `clearScreen: false`. | cargo's output stays readable when Tauri runs Vite for you. | Vite's default. |
| `__APP_VERSION__` is defined from `package.json` in `vite.config.ts`. | One source of truth for the version the UI prints; `package.json` is where npm reads it anyway. | A literal in the shell bar. (The same string still lives in `tauri.conf.json` and `Cargo.toml`, synced by hand.) |
| `tsconfig.json` includes `tests/`; a type error in a test blocks the build. | Tests stay honest — a test that fails to type-check is a test that lies. | Checking `src/` only. |
| `moduleResolution: "bundler"`. | Imports resolve the way Vite resolves them (package `exports` maps, extension-less relative paths). | Node's classic resolution. |
| No `@types/node`; a test reads a repo file through `node:fs` typed by the one-function `tests/node-fs.d.ts`, or through `import.meta.glob(?raw)`. | A new dependency is ask-first, and every Node type in the app's type check would let app code call `fs` by accident; the declaration admits exactly `readFileSync`. | `@types/node` for the whole project. |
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
| When a running app locks `src-tauri/target/`, the cargo gate runs in a separate `CARGO_TARGET_DIR`. | Windows refuses to overwrite a binary a running process holds ("Access is denied"); the gate must still run, and the user's app must not be killed for it. | Skipping the Rust gate; closing the user's app. |

### The canvas gate

| Decision | Why | What we rejected |
| --- | --- | --- |
| Smoothness is measured by driving a real browser over CDP (`scripts/perf/`), and judged on the release build (`--prod`) on an otherwise idle machine. | A unit test cannot see a frame; React's development bundle is far slower on a populated canvas (fit-all pan at 400 cards: 126 fps dev, 158 fps release), so a dev number misleads in both directions. | Judging by eye; judging from `tauri dev`. |
| The gate uses no npm dependency: Node 22's global `WebSocket` and `fetch` plus a tiny CDP client (`cdp.mjs`). | A new dependency is ask-first; a few hundred lines of CDP cover input, screenshots, traces and the layer tree. | Puppeteer or Playwright. |
| Each script runs its own Vite server on its own port (bench 5199, smoke 5198, zoom probe 5197, Shift probe 5196) with its own dependency cache, a throwaway browser profile, and refuses a port that already serves something; 5173 is never used. | The bench and the smoke can run side by side; your dev server, its pre-bundled dependencies and your real data are never touched. | One shared port; reusing the user's dev server or profile. |
| The perf Vite config turns off HMR and the file watcher. | An edit made while a bench runs must not reload the page in the middle of a measurement. | The app's dev config as it is. |
| Seed v2 holds every node type (notes and their edges, references into every generator, piles, a sequence card, the python cards, an audio asset, an unknown-type placeholder) with a thumbnail for every card; `--seed 1` reproduces the first bench's lighter canvases. | A gate must cost the canvas what a real one costs; the reproduction run proves the harness matches the earlier numbers separately from the heavier seed (seed v2 made the same code run pans at about 22 fps instead of 30). | Benchmarking only media cards. |
| `out/baseline-v2.json` — the canvas before the engine existed, four modes, 100 and 400 cards — is the reference ratio rules read by exact mode name; it must keep those four modes and sizes. | A ratio is only honest against the same seed, mode and size; `tests/perfGate.test.ts` reads it. | Comparing against the first, lighter baseline. |
| The judge is pure (`assert.mjs`), typed through `assert.d.mts` for vitest; a missing scenario or metric fails, and a profile that checked nothing fails. | A gate that cannot read its number must never pass; the judge is unit-tested without a browser. | Skipping what is missing; `allowJs` in the type check. |
| An accepted miss is an `exception` inside the profile that accepts it: one rule, exact modes / sizes / scenarios, its own limit, optional `requires`, and a written `why`; only profile `A` carries any, and none loosens a frame-rate rule of a GPU mode. | The release acceptance must say exactly what it tolerates and why, while the rule itself stays strict everywhere else (the renderer profile alone still names the miss). | Editing the threshold; deleting the rule; a global tolerance. |
| The release acceptance accepts two misses: software-raster full-pane pans at DPR 2 (≥ 25 fps against 55; measured 26.3 / 28.3) and the browser profile's first-ever cold open at 100 cards (≤ 450 ms with the mount ≤ 100 ms; measured 408). | The first is software drawing only (the GPU path holds 148-158 fps there; the dot grid alone holds the software pane near 27 fps and the one structural lever makes software slower); the second is shader compiles on a fresh profile with no script, while the 400-card cold open paints in 130 ms. | Hiding the dot grid (a visible change for 43-46 fps that still misses); a composited layer under software raster. |
| The smoke keeps an `EXPECTED_FAIL` ratchet: a listed failure does not fail the run, an unexpected pass and a stale row do. | A known failure is visible without blocking unrelated work, and the change that fixes it must make the check required at once. | Warning only on an unexpected pass; deleting failing checks. |
| A card type's `select:<type>` row is separate from its `ring:<type>` row. | A missing ring must never hide a click that stopped selecting. | One combined row. |
| The ring check compares screenshot pixels on all four sides of the card's content box (a side passes when 60 % of some line from 3 px inside to 8 px outside changed). | It does not depend on how the ring is drawn, so it survives any change of the ring's CSS. | Reading an outline's computed style. |
| The playback checks allow at most 2 store writes in 2 s of playback, not 0. | One event commit (a loop wrap, a seek) is legitimate; per-frame writing is about 300 in 2 s. | A strict 0 that a correct commit could make flaky. |
| The counters are declared once (`COUNTERS` in `perf.ts`) and exposed as the frozen, read-only `window.__bcvPerf` in every build. | The bench must read counters on the production bundle without importing app modules; one list keeps the HUD, `debug.perf` and the bench in step. | A debug dispatch global on `window` (a security-posture change); ad-hoc globals per counter. |
| The default output tag is `last` (git-ignored); only the reference results are committed. | A run without a tag must never overwrite a baseline; a change's own run is evidence for its review, not history. | Committing every run. |
| Full-page pictures are JPEG; every page probe's frame wait gives up after 1 s. | A PNG at DPR 2 with the panels closed was big enough to close the DevTools socket and hang the run; a stalled renderer must not hang the bench. | PNG everywhere; unbounded waits. |
| The zoom probe counts Chromium's tile-manager out-of-memory signals during continuous sweeps and requires 0. | A long zoom-out with a layer kept at its old raster scale exhausted GPU memory and the app's chrome flashed black (197 signals in one sweep at 400 cards, 2x); the signal is what the eye saw, as a number. | Judging the flashes by eye; frame rate alone (it hides dropped tiles). |

### Running

| Decision | Why | What we rejected |
| --- | --- | --- |
| `isTauri` is computed once in `platform.ts` from `"__TAURI_INTERNALS__" in window`; every desktop-only feature feature-detects on it (I1). | One page for every mode; the browser build stays a first-class way to develop and test the UI. | A build-time flag and two bundles. |
| Browser mode's limits are named (session blob URLs, no scans, no workers, no gateway, no installed plugins, no close handshake, unencrypted secrets with a warning) and never crash. | Honest degradation beats a broken feature; the warning keeps a developer from mistaking the fallback for the keychain. | Hiding the features in the browser. |
| The splash is static HTML + inline CSS in `index.html`, with the same class names as `BootSplash.tsx`; the window opens maximized with a dark `backgroundColor`. | It must paint before the bundle exists — a JavaScript overlay paints after the 1.5 MB bundle; one look for both halves makes the handoff invisible; the dark background kills the white flash. | A JS-only overlay. |
| The Google Fonts link loads as `media="print"` and flips to `all` on load. | The first paint must not wait on the network; offline the system stack stands in. | A blocking stylesheet; bundling the fonts. |
| The release exe embeds `dist/` through `generate_context!()` and is a GUI program in release (`windows_subsystem = "windows"`). | One self-contained file, no web server, no loose files, no console window behind the app. | Serving the page from a folder. |
| The only bundle target is MSI. | One installer to test on Windows, the only platform the app targets. | NSIS, portable zips. |
| `BCV_AGENT_DISABLE` and `BCV_WORKER_DISABLE` are read by **Rust** at launch. | A way to run without a subsystem while debugging; the page never reads the environment (secrets live in the keychain, not env vars). | Settings the page reads from `import.meta.env`. |
| The Tauri bridges (`workerBridge`, `agentBridge`) and the document canvas builder load through dynamic `import()`. | The boot bundle stays small and browser mode never loads Tauri code. | Static imports in the command definitions. |
| The thumbnail encoder runs as a Vite module worker. | Encoding a 480 px WebP must never take main-thread time while the canvas moves; the bundler emits the worker as its own file. | Encoding on the main thread. |
| The handbook and every in-repo plugin's docs are inlined into the bundle with `import.meta.glob(?raw, eager)`; the architecture guide stays out. | "Bundled with the app" means frozen at build time, no runtime fetch; the guide is developer-only and would double the bundle. | Fetching docs at run time; bundling the guide. |
| The HUD shows `DEV` / `PROD` (`BUILD` in `perf.ts`, from `import.meta.env.DEV`). | Anyone judging smoothness must know which bundle they are looking at in one glance. | Inferring it from the window title. |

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
| `setup-python.mjs` also links the venv into the repo's release folder (`src-tauri/target/release/python/.venv`, a junction on Windows; the same files, nothing copied). | A release build looks only beside its own exe, so the repo's release build ran with the venv set up and still said "no Python environment"; the link puts the venv where the release build looks without widening where it looks. | Letting a release build look in the repo (it would look outside its own folder, which an installed copy must never do); copying the venv (gigabytes of torch); a `PYTHON_WORKER_EXE` set by the script (an environment variable reaches only programs started later from a shell that already has it). |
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
| React Flow is not patched or forked; the canvas engine relies only on behaviour a test can see (`tests/nodeGeometry.load.test.ts` adopts a node with a declared box and handles and checks that no `dimensions` change follows; a control without the mirror is measured). | A patch is a dependency change (ask-first) and breaks on every upgrade; a test tells us the day an upgrade changes the behaviour. | Patching its ResizeObserver; a fork. |

### Data on disk

| Decision | Why | What we rejected |
| --- | --- | --- |
| Secrets live only in the keychain under `bcv/<pluginId>`; the IndexedDB fallback is `secure: false` and says so. | A secret must never ride an event, a log, a snapshot or an env var; the page never reads the environment. | Environment variables read by the page. |
| Installed plugins live under `$APPDATA/plugins/<id>/`, and `fs:allow-remove` is scoped to that folder alone. | The one delete permission is purpose-bound to the app folder; uninstall must not strand half-removed state. | An unscoped `**` remove grant. |
| Generated outputs (`dist/`, `target/`, `binaries/`, `gen/`, `.venv`, the perf caches and runs) are git-ignored; the two lock files and the perf reference results are committed. | Commit inputs, pins and references, never outputs — every machine rebuilds identical bits. | Committing `dist/` or every bench run. |
| Derived media records (`thumb:` pictures of about 13-50 KB, `peaks:` records of 2.5 KB) live in the blob store and are never collected; a factory reset clears them. | Made once and kept is what makes an open instant; collecting needs reference counting the blob store does not have (posters are not collected either). | Re-making them every launch; a garbage collector. |

## Rules that must hold

- **I1** — browser mode (`npm run dev`, `isTauri === false`) keeps working; kernel code is DOM-optional and Tauri-optional; desktop-only features feature-detect, never crash.
- **I2** — `npm run tauri dev` works: OS drop, the Import picker, asset-protocol playback.
- **I3** — `tsc --noEmit` passes and stays passing. **I4** — every vitest suite passes; assertions may move, never silently weaken.
- **I14** — the Docs Hub, the architecture guide and `.claude/skills/` reflect reality; the mirror is generated, never edited by hand.
- **C23** — the page must stay unable to run programs: workers are spawned from Rust, the interpreter is discovered by Rust, and the capability file never widens for convenience.
- `npm run check` before every commit; `npm run build` before ending a session; any commit touching `src-tauri/` runs `cargo check && cargo clippy -- -D warnings && cargo test` by hand.
- A change that touches the canvas runs `node scripts/perf/smoke.mjs` (exit 0); a performance claim is a release-build bench run judged with `--assert`; perf gates run on an idle machine.
- The smoke's `EXPECTED_FAIL` table only loses rows; a fixed check's row is deleted in the same change.
- `thresholds.json` changes (a rule, a limit, an exception) are owner decisions; an exception is scoped, reasoned and never loosens a GPU-mode frame-rate rule.
- `out/baseline-v2.json` keeps its four modes at 100 and 400 cards; the gate never uses port 5173.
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
| [src/platform/platform.ts](../../src/platform/platform.ts) | `isTauri`, `toMediaSrc`, the pickers, the OS drop listener and the close handshake — the desktop / browser seam. |
| [src/platform/workerBridge.ts](../../src/platform/workerBridge.ts), [agentBridge.ts](../../src/platform/agentBridge.ts) | The only files where worker and agent plumbing touch `@tauri-apps`; injected into the kernel. |
| [src/debug/perf.ts](../../src/debug/perf.ts), [src/debug/DebugHud.tsx](../../src/debug/DebugHud.tsx) | `COUNTERS`, spans, `window.__bcvPerf`, `BUILD`; the HUD with the DEV / PROD badge (F8). |
| [scripts/](../../scripts/verify.sh) | `verify.sh`, `build-worker.mjs`, `setup-python.mjs`, `check-theme-tokens.mjs` + its baseline, `sync-skills.mjs`, `scaffold.mjs`. |
| [scripts/perf/README.md](../../scripts/perf/README.md) | The canvas gate's manual: every flag, scenario, metric, profile, smoke check and caveat. |
| [scripts/perf/canvas-bench.mjs](../../scripts/perf/canvas-bench.mjs), [smoke.mjs](../../scripts/perf/smoke.mjs), [zoom-glitch.mjs](../../scripts/perf/zoom-glitch.mjs) | The benchmark, the click-level smoke, the GPU-memory probe. |
| [scripts/perf/harness.mjs](../../scripts/perf/harness.mjs), [cdp.mjs](../../scripts/perf/cdp.mjs), [page-bench.js](../../scripts/perf/page-bench.js), [seed-page.js](../../scripts/perf/seed-page.js), [vite.perf.config.mjs](../../scripts/perf/vite.perf.config.mjs) | What the scripts share: own server and profile, the DevTools client, the in-page probes, the seed, the gate's Vite config. |
| [scripts/perf/assert.mjs](../../scripts/perf/assert.mjs), [assert.d.mts](../../scripts/perf/assert.d.mts), [thresholds.json](../../scripts/perf/thresholds.json) | The pure judge, its types, the profiles (with `A`'s exceptions). |
| [scripts/perf/out/baseline-v2.json](../../scripts/perf/out/baseline-v2.json), [scripts/perf/out/release.json](../../scripts/perf/out/release.json) | The reference before the canvas engine; the release acceptance run. |
| [tests/perfGate.test.ts](../../tests/perfGate.test.ts) | The judge's strictness, the exceptions' bounds, every rule reading a recorded number. |
| [tests/node-fs.d.ts](../../tests/node-fs.d.ts) | The one `node:fs` function the tests may use. |
| [.husky/pre-commit](../../.husky/pre-commit) | The hook: write the mirror, stage it, `npm run check`. |
| [tests/setup.ts](../../tests/setup.ts) | Arms the provider plugin before every suite. |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) | The contract: `build`, the window, security, `bundle` (MSI, `externalBin`, `resources`). |
| [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml), [Cargo.lock](../../src-tauri/Cargo.lock) | The workspace and the app crate's dependencies. |
| [src-tauri/build.rs](../../src-tauri/build.rs) | `tauri_build::build()` — schemas, the Windows resource. |
| [src-tauri/src/main.rs](../../src-tauri/src/main.rs) | The shell: plugins, the keychain commands, `.setup()` starting the gateway and the supervisor, the close hook. |
| [src-tauri/src/closing.rs](../../src-tauri/src/closing.rs) | The close handshake ([chapter 3](03-the-desktop-shell.md)). |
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
- **`vite.config.ts` and `scripts/` are not type-checked** by the build — only `src/` and `tests/` are. Your editor is the only thing that will complain (the perf judge has its own `.d.mts` so the tests can type its use).
- **The commit was refused.** Read the hook's output: the first failing step names the problem. Fix it; never `--no-verify` and never `HUSKY=0`.
- **"NEW literal colours below :root".** You typed a hex value into `styles.css`. Make it a token in `:root` and `DEFAULT_TOKENS`, or, for a genuine one-off tint, run `check-theme-tokens.mjs --update` and justify it in `docs/handbook/theming.md`.
- **"sync-skills --check: mirror out of date".** You edited a plugin's `docs/` and ran `check` outside a commit. Run `node scripts/sync-skills.mjs`; the hook does it for you at commit time.
- **"It is smooth on my machine" from `tauri dev`.** That is the development bundle; press F8 and read the `build` cell. Judge on PROD, and quote the bench, not the eye.
- **A bench result vanished.** A run without `--tag` writes `out/last.json`, which the next run overwrites and git ignores. Pass `--tag <name>` to keep one; it still stays untracked unless it becomes a reference.
- **The bench numbers are noisy.** Another build, test run or bench on the same machine steals CPU and GPU. Run gates on an idle machine, compare like modes only (`meta.mode`), and re-sample before concluding.
- **The smoke prints `UNEXPECTED-PASS` and exits 1.** You fixed a known failure: delete its `EXPECTED_FAIL` row in the same change. `STALE` means a row matches no check any more: fix the check or delete the row.
- **The bench refuses to start: "port already serves something".** A previous run is still alive or another tool owns 5199 / 5198 / 5197 / 5196. Stop it; the harness never shares a port.
- **Workers say `unavailable`.** Run `node scripts/build-worker.mjs` once (the media worker) or `node scripts/setup-python.mjs` once (the Python worker) and restart the app. Neither binary nor venv is in git. The release build at `src-tauri/target/release` finds the venv only through the link the setup script makes beside it (`target/release/python/.venv`); a `cargo clean` deletes that link with the rest of `target/`, so run the setup script again after one (it skips what is already installed).
- **`tauri build` fails with a bare `ENOENT`.** `src-tauri/binaries/media-worker-<triple>.exe` is missing; `build-worker.mjs` makes it.
- **cargo says "Access is denied".** The running app holds a file under `src-tauri/target/`. Close it, or point `CARGO_TARGET_DIR` at a scratch folder for the gate.
- **Three IndexedDB homes.** Dev mode, the installed release and Chrome each have their own origin and therefore their own databases. Canvases made in one do not appear in another — including the canvas you want to judge on the release build.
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
- **gate** — a check that must pass before a commit, a session end, a release or a smoothness claim (`check`, `build`, `verify.sh`, the canvas gate).
- **ratchet** — a gate that may only tighten: the theme gate's literal baseline, the smoke's `EXPECTED_FAIL` table.
- **pre-commit hook** — the husky script git runs before every commit: write the skills mirror, then `npm run check`.
- **skills mirror** — `.claude/skills/bcv-plugin-<id>/`, generated from `src/plugins/<id>/docs/`; never edited by hand.
- **canvas gate** — `scripts/perf/`: the benchmark, the click-level smoke and the zoom probe that measure the canvas in a real browser.
- **bench** — `canvas-bench.mjs`: seeded canvases of 100 and 400 cards, real input, numbers per scenario in `out/<tag>.json`.
- **smoke** — `smoke.mjs`: the click-level checks of what a person would notice; exit 0 required.
- **zoom-glitch probe** — `zoom-glitch.mjs`: continuous zoom sweeps that count the GPU tile manager's out-of-memory signals.
- **profile** — a named list of rules in `thresholds.json`; `A` is the release acceptance.
- **exception (gate)** — an accepted, scoped and reasoned miss of one rule inside a profile.
- **baseline-v2** — `out/baseline-v2.json`, the reference run before the canvas engine, read by ratio rules.
- **seed v2** — the bench's canvases: every node type, in bands, with posters and thumbnails.
- **`window.__bcvPerf`** — the frozen, read-only running totals of the declared counters the bench reads.
- **DEV / PROD** — the HUD's badge for React's development bundle and the release bundle; smoothness is judged on PROD.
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
