# 3. The desktop shell: Tauri, the Rust side, the workers and the gateway server

## Purpose

B-Roll Canvas is a web page (React, TypeScript) that the user opens as a normal Windows program. The *desktop shell* is everything that makes that possible and everything the page cannot do on its own: open a window, play a video straight from `C:\`, show the "Open file" dialog, read and write folders, keep a password in the Windows keychain, run heavy programs (file hashing, a speech model, a waveform) without freezing the picture, let an outside agent such as Claude Code operate the app, and make sure the last edit is saved when the user closes the window.

The goal is a page that feels like a native editor — nothing lags, the machine stays usable while a model runs, a crash in a helper never takes the window down, closing the window never loses an edit — while the page itself stays **unable to run any program**. That last point is the security stance of the whole shell: a bug in the page, or a hostile script that reaches it, must not be able to launch anything.

How we achieve it: Tauri (a Rust framework) builds a small Rust program that owns the window and puts the page in a WebView2 (the Edge engine already on every Windows machine). The Rust side is deliberately thin — four files. `main.rs` opens the window, registers two Tauri plugins (dialog, file system), four keychain commands, and starts two services. `supervisor.rs` spawns and watches the *workers* (separate helper processes that speak one line of JSON at a time over their standard input and output) and routes every task to the worker that declared it can answer that kind. `gateway.rs` runs a tiny HTTP server on the machine's own loopback address so an agent can call the app's tools with a per-launch password. `closing.rs` holds the main window's close until the page says its last save is written (or 4 seconds pass). Every power the page gets from Rust is listed in one file, the capability file, and every page-side use of Tauri sits behind a small seam (`src/platform/`) so the same page also runs as a plain browser demo.

## Words you need

| Term | Meaning |
| --- | --- |
| Tauri | A framework that wraps a web page in a native window driven by a small Rust program; the page talks to Rust over IPC. |
| WebView2 | The browser engine (Edge / Chromium) that Windows ships; Tauri puts our page inside it. |
| Process | One running program with its own memory. The app has two at the core (Rust host + WebView2 page) plus one per worker. |
| IPC | Inter-process communication — messages between the page and Rust. Tauri offers two shapes: `invoke` (page asks, Rust answers) and *events* (Rust pushes, page listens). |
| `invoke` | The page-side call `invoke("name", args)` that runs a `#[tauri::command]` function in Rust and resolves with its result. |
| Tauri event | A named message Rust emits (`app.emit("name", payload)`) and the page receives with `listen("name", cb)`. Not the app's own event hub. |
| Capability / ACL | The allow-list file `capabilities/default.json`. A plugin command the page may call must be named there; everything else is refused by the host. |
| Scope | The path pattern a file-system permission applies to (`**` = anywhere; `$APPDATA/plugins/**` = one folder tree). |
| Asset protocol | Tauri's built-in file server: `convertFileSrc(path)` turns a disk path into an `http://asset.localhost/…` URL a `<video>` can stream. |
| CSP | Content Security Policy — a browser rule set that limits where a page may load scripts, styles and media from. Ours is off (`null`). |
| Bundle | The installer Tauri builds (`msi`) and the extra files it ships: `externalBin` (worker executables) and `resources` (plain files). |
| Target triple | Rust's name for a platform, e.g. `x86_64-pc-windows-msvc`. Tauri names a shipped binary `<name>-<triple>.exe`. |
| Close handshake | The exchange that lets the last save land: Rust holds the window's close, tells the page `app://close-requested`, and closes when the page answers `app_close_ready` or after a 4 s grace. |
| Grace | The longest the close waits for the page (`CLOSE_GRACE`, 4 s): a hung page can never make the app impossible to close. |
| Worker | A separate OS process the Rust host spawns and watches; it does heavy work and reports over stdio. Never called a sidecar here (that word means the Library's manifest file). |
| Supervisor | The Rust module that spawns workers, reads their lines, watches heartbeats, restarts crashes and routes tasks. |
| NDJSON | "Newline-delimited JSON": one JSON object per line. The worker wire. |
| stdio | A process's standard input (stdin), output (stdout) and error stream (stderr). The supervisor writes tasks to a worker's stdin and reads answers from its stdout. |
| Hello | The first line a worker prints: its id, version and the task *kinds* it answers. |
| Kind | The name of a task type (`hashFile`, `transcribe`, `peaks`, …). Tasks route by kind. |
| `started` line | An optional line a worker prints when it takes a task off its own queue. The page's run moves from Queued to Running on it, so a task waiting behind a busy worker never looks like it is running. |
| Runner thread / lane | Inside the Python worker, a thread that takes tasks from one queue and runs them one at a time. There are two: the *heavy* lane (`transcribe`) and the *light* lane (`pyInfo`, `probeAudio`, `peaks`). |
| Heartbeat | A "still here" line every 500 ms. Three missed beats flag the worker *unresponsive*. |
| Strike | One real crash. Three strikes and the supervisor stops restarting that worker until the next launch. |
| Backoff | A growing pause before a restart (0.5 s, 2 s, 8 s). |
| venv | A Python virtual environment — a private folder with its own `python.exe` and packages. |
| Gateway | The HTTP server in `gateway.rs` that outside agents call. |
| MCP | Model Context Protocol — the standard an AI tool (Claude Code) uses to discover and call another program's *tools*. |
| JSON-RPC | The envelope MCP rides on: `{jsonrpc, id, method, params}` in, `{id, result}` or `{id, error}` out. |
| Bearer token | A password sent as the `Authorization: Bearer <token>` header. Ours is random and new on every launch. |
| Loopback / 127.0.0.1 | The address that only reaches the same computer. The gateway binds nothing else. |
| Oneshot channel | A single-use mailbox: one side waits, the other drops exactly one value in. Pairs an HTTP request with the page's answer. |
| Origin | The `scheme://host:port` a browser page comes from. The gateway refuses requests whose `Origin` header names a foreign site. |
| DNS rebinding | An attack where a web page on an attacker's domain is made to point at 127.0.0.1. The origin check defeats it. |
| Constant-time compare | Comparing two strings so the time taken does not reveal how many leading characters matched. |
| Keychain | Windows Credential Manager, reached through the `keyring` crate. Where plugin secrets live. |
| Transport (injected) | The small object holding the Tauri calls, handed *into* kernel code so the kernel never imports Tauri itself. |
| Seam | A file that is the one place a concern touches an outside library (`src/platform/platform.ts` for Tauri). |
| RSS | Resident set size — a process's memory in RAM, shown in the Processes tab. |
| Priority class | Windows' scheduling rank for a process. Workers run *below normal* so the page always wins the CPU. |
| Fingerprint | The Library's content id: SHA-256 over a file's first 128 KB, last 128 KB and size. |
| Big-endian | Byte order with the most significant byte first — how the size is fed into the fingerprint. |

## How it works

### Two processes, one channel

```text
 ┌──────────────────────────── PROCESS 1: the Rust host (B-Roll Canvas.exe) ───────────────────┐
 │  main.rs                                                                                     │
 │    tauri::Builder                                                                            │
 │      ├─ the window (tauri.conf.json: maximized, dark, drag-drop on, zoom hotkeys on)         │
 │      ├─ .plugin(dialog)      → "plugin:dialog|open"                                          │
 │      ├─ .plugin(fs)          → "plugin:fs|read_dir / stat / open / read / write_file …"      │
 │      ├─ .setup: gateway::start(app)   (HTTP server thread, 127.0.0.1:8517+)                  │
 │      │          supervisor::start(app) (worker loops thread)                                 │
 │      ├─ .on_window_event: closing::on_window_event  (holds the main window's close)          │
 │      ├─ .invoke_handler: app_close_ready · secret_set/get/has/delete · agent_response ·      │
 │      │                   get_agent_info · agent_selftest · worker_task · worker_cancel ·     │
 │      │                   worker_kill · get_worker_info                                       │
 │      └─ the asset protocol (http://asset.localhost/<path>)                                   │
 │                                                                                              │
 │  gate in front of every PLUGIN command: capabilities/default.json                            │
 │  (the app's own #[tauri::command]s need no entry — they are ours by definition)              │
 │                                                                                              │
 │  supervisor.rs ──stdin/stdout pipes──▶ media-worker.exe      (hashFile, probeMeta)           │
 │                 ──stdin/stdout pipes──▶ python.exe broll_worker.py                           │
 │                                         heavy lane: transcribe                               │
 │                                         light lane: pyInfo, probeAudio, peaks                │
 │  gateway.rs    ◀──HTTP──  Claude Code / curl on this computer                                │
 └──────────────────────────────────────────┬───────────────────────────────────────────────────┘
                                            │  invoke (page → Rust, answers)
                                            │  events (Rust → page): agent://request,
                                            │          worker://event, worker://metrics,
                                            │          app://close-requested
 ┌──────────────────────────────────────────┴───────────────────────────────────────────────────┐
 │  PROCESS 2: the page in WebView2 (dist/ or the Vite dev server)                              │
 │    src/platform/platform.ts     isTauri · toMediaSrc · pickMediaFiles · listenForOsFileDrops │
 │                                 onAppCloseRequested (the close handshake's page half)        │
 │    src/platform/agentBridge.ts  agent://request  ⇄  invoke("agent_response")                 │
 │    src/platform/workerBridge.ts worker://event / worker://metrics ⇄ invoke("worker_task"…)   │
 │    src/state/settingsWiring.ts  createTauriSecretStore(invoke)                               │
 │    src/shell/uiScale.ts         getCurrentWebview().setZoom                                  │
 │    plugin-fs / plugin-dialog    the Library, the exporter, the prompts store, installed      │
 │                                 plugins, the python-models executor                          │
 └──────────────────────────────────────────────────────────────────────────────────────────────┘
```

The page is where the logic lives (probing, thumbnails, storage, the command bus). Rust holds only what a page cannot do: the window, disk access behind the allow-list, the keychain, processes, a network listener, and the moment the window closes. When the page runs in Chrome instead (`npm run dev`, `isTauri === false`) every one of those doors answers "not available" or uses a browser stand-in, and the app still works (I1).

### `main.rs`, in plain words

[main.rs](../../src-tauri/src/main.rs) is short; here is what each part does.

- `#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]` — a release build is a GUI program with **no console window**. Consequence: nothing in Rust may print to stdout for humans; every narration goes to the page (the Terminal) as an event.
- `mod closing; mod gateway; mod supervisor;` — the three services live in their own files.
- `entry(service, key)` — the guard in front of the keychain. A secret's service name must start with `bcv/` (it is `bcv/<pluginId>`) and the key must not be empty, so one plugin cannot read another program's credentials.
- `secret_set` / `secret_get` / `secret_has` / `secret_delete` — the four `#[tauri::command]`s the page's secret store calls. `get` answers `None` for a missing entry instead of an error; `delete` of a missing entry is a success.
- `main()` — builds the app: the dialog plugin, the fs plugin, then `.setup(...)` runs `gateway::start` and `supervisor::start` exactly once, before the window shows. `.on_window_event(closing::on_window_event)` hooks every window event so the main window's close can be held. `invoke_handler` lists every command the page may `invoke`, `closing::app_close_ready` first. `run(generate_context!())` reads `tauri.conf.json` at compile time and starts the window.

There is no `lib.rs`; `build.rs` is one line (`tauri_build::build()`) that lets Tauri embed the config and the capability schema. [Cargo.toml](../../src-tauri/Cargo.toml) declares a *workspace* whose second member is the media worker, so one lockfile and one `cargo check / clippy / test` cover both.

### The close handshake: life of "the user closes the window"

The page saves the open canvas on a schedule (1.5 s after the last change, chapter [05](05-state-controller-and-storage.md)). An edit made a moment before the user clicks the window's X must still reach the disk, and WebView2 does not reliably run the page's `pagehide` — let alone finish an asynchronous IndexedDB write — while its window is being destroyed. So Rust holds the close and asks.

```text
 the user clicks X on the main window
   └ Rust  closing::on_window_event(CloseRequested)
       ├ not the "main" window, or CLOSE_ALLOWED already → let it close
       ├ api.prevent_close()                              the window stays open
       ├ CLOSE_ASKED was already set → return            a second click while waiting is ignored
       ├ window.emit("app://close-requested")            (an emit that fails releases at once)
       └ a thread sleeps CLOSE_GRACE (4 s), then release(window)
   ─────────── Rust │ ──────────────────────────────────────────── page ───
   platform.ts  onAppCloseRequested's listener → beforeClose()
       = controller's flush("close") = saveNow()
           the save scheduler's FLUSH: waits for a save in flight, then writes the open canvas
           now (busy or not), on the canvas lane
       a failed save is logged to the Terminal ("save on close failed …") and never blocks the close
       .finally → invoke("app_close_ready")
   ─────────── page │ ──────────────────────────────────────────── Rust ───
   closing::app_close_ready(window)
       acts only when window.label() == "main" AND CLOSE_ASKED (a close is being held)
       → release(window): CLOSE_ALLOWED.swap(true) — the first of {answer, grace} wins → window.destroy()
```

`app_close_ready` is not a way for page code to destroy the window at any other time: without a held close it does nothing. The webview only *listens* to an event (granted by `core:default`) and calls one of the app's own commands, so the handshake needs no capability entry and widens nothing. `armSaveFlushes()` (called once by `initApp`) arms the page half together with the two browser-side flushes (`visibilitychange` → hidden, `pagehide`); in a plain browser `onAppCloseRequested` is a no-op and those two cover it. A close that arrives before the page booted waits out the grace and closes.

### `tauri.conf.json`

[tauri.conf.json](../../src-tauri/tauri.conf.json), key by key:

| Key | Value | Why |
| --- | --- | --- |
| `build.beforeDevCommand` / `devUrl` | `npm run dev`, `http://localhost:5173` | `npm run tauri dev` starts Vite and points the window at it. |
| `build.beforeBuildCommand` / `frontendDist` | `npm run build`, `../dist` | A release embeds the built page. |
| `app.windows[0]` | 1500 × 940, `maximized: true`, `backgroundColor: "#121212"` | The window opens full-size and dark, so no white flash before the page paints (the static splash in `index.html` takes over from there). Tauri labels it `main` — the label the capability file and the close handshake name. |
| `dragDropEnabled: true` | on | Tauri's native drop handler is what gives the page **real file paths** for OS drops. Side effect: on Windows it swallows HTML5 drag events inside the page — the reason every in-app drag is a pointer drag with a ghost. |
| `zoomHotkeysEnabled: true` | on | WebView2 swallows touchpad pinches when its own pinch zoom is off; with it on, a pinch reaches the page as Ctrl + wheel and the canvas decides. The page then stops itself from ever zooming: `installZoomGuard()` prevents Ctrl + wheel outside the canvas, and the key router prevents Ctrl + = + - _ 0 (and still routes them to the canvas's zoom). Side effect: WebView2 keeps the browser's accelerator chords (Ctrl+Shift+D and friends), so app shortcuts avoid them. |
| `security.csp: null` | off | The page loads fonts from Google and calls provider APIs; a CSP is a hardening step not taken. |
| `security.assetProtocol` | `enable: true`, `scope: ["**"]` | Any file the user can read may be streamed to a `<video>` — required for "drop clips from anywhere". |
| `bundle.targets` | `["msi"]` | One Windows installer. |
| `bundle.externalBin` | `["binaries/media-worker"]` | Tauri appends the host triple and `.exe`, ships the file next to the app exe, and renames it to the plain name at install. `scripts/build-worker.mjs` puts the file there; a missing file fails `tauri build`. |
| `bundle.resources` | `["python/worker/*"]` | The Python worker *script* ships as a plain file in the resource folder. The venv does not (see the Python section). |
| `bundle.icon` | `icon.ico`, `icon.png` | The app icon. |

### `capabilities/default.json`, permission by permission

The capability applies to the one window, `main`. Tauri refuses any plugin command not listed here with "not allowed by ACL". The app's own `#[tauri::command]`s (secrets, agent, worker, `app_close_ready`) need no entry.

| Permission | Scope | Who uses it and why |
| --- | --- | --- |
| `core:default` | — | Tauri's baseline: events (the page listens to `worker://event`, `agent://request`, `app://close-requested`), the window handle, `convertFileSrc`, drag-drop events. |
| `core:webview:allow-set-webview-zoom` | — | [uiScale.ts](../../src/shell/uiScale.ts): the interface scale (`kernel.uiScale`) is the WebView's own zoom, so text, icons and panels scale together while the canvas's zoom stays. |
| `dialog:default` | — | The native "Open" dialog: `pickMediaFiles` (Import media), the Library's root picker, the exporter's folder picker, the prompts store's image picker. |
| `fs:default` | — | The fs plugin's baseline, including its built-in deny list (the WebView2 profile folder stays off limits; a deny beats an allow). |
| `fs:allow-read-dir` | `**` | The Library scan walks folders recursively; the installed-plugins loader lists `$APPDATA/plugins`. |
| `fs:allow-stat` | `**` | `statFile` (size + mtime for the probe-cache key and the waveform record's key, "Send to Library"), the Library scan. |
| `fs:allow-exists` | `**` | Manifest and plugin-folder checks; the python-models executor checks its written clip. |
| `fs:allow-open` + `fs:allow-read` + `fs:allow-seek` | `**` (open); read/seek act on the handle | `fingerprintPath` opens a file once and reads only its head and tail — the whole point of the fingerprint is not reading the middle. |
| `fs:allow-read-text-file` | `**` | The Library manifest (`.broll-library.json`), an installed plugin's `plugin.json` and its bundle text (imported through a blob URL). |
| `fs:allow-write-text-file` | `**` | The Library writes its manifest beside the scanned folder. |
| `fs:allow-write-file` | `**` | The exporter, the plugin installer, and the python-models executor writing a generated clip once under `$APPDATA/python-models/`. |
| `fs:allow-copy-file` | `**` | The exporter copies clips into the chosen folder; the installer copies a bundle. |
| `fs:allow-mkdir` | `**` | The installer creates `$APPDATA/plugins/<id>/`. |
| `fs:allow-read-file` | `**` | The prompts store reads example images; the installer reads a bundle's bytes; the in-page waveform decode of a disk file the user inspects. |
| `fs:allow-remove` | `$APPDATA/plugins/*`, `$APPDATA/plugins/**` | The **only** delete permission, purpose-bound to uninstalling a plugin folder ([tauriFs.ts](../../src/plugins/installed/tauriFs.ts)). Uninstall tombstones the plugin if the call fails, never leaving half-removed state. |

What is *absent* is as deliberate as what is present: no `shell`, no `process`, no `opener`, no `rename`, no unscoped `remove`, no window-destroy permission, no second window. The page cannot run a program, cannot open a URL in the system browser, cannot delete outside its plugins folder, and cannot close its own window except by answering a close Rust is holding.

### The asset protocol: life of "a card plays a local clip"

```text
 a card's hover intent fires          CardMedia / MediaView's <video>
   src = toMediaSrc(path, ephemeral)         platform.ts
        ephemeral or browser → the blob: URL as-is
        desktop              → convertFileSrc(path)
                               = "http://asset.localhost/C%3A%5Cclips%5Ca.mp4"
   WebView2 issues GET … with a Range: header
   ───────────────── page │ ───────────────────────────── Rust host ──
   Tauri's asset handler: decode the path · refuse ".." · check the scope ("**")
                          · open the file · answer 206 Partial Content for the range
   ───────────────── Rust │ ───────────────────────────── page ───────
   WebView2 decodes with its own codecs and paints
```

`toMediaSrc` in [platform.ts](../../src/platform/platform.ts) is the one decision point. Range answers are what let a `<video>` seek without downloading the whole file, which is how the media plane keeps "disk media streams, never `fetch()`ed whole for display" (I11). The asset origin (`asset.localhost`) differs from the page's origin (`tauri.localhost`), so a frame drawn into WebGL would be *tainted*; `crossOriginFor(url)` in [renderer.ts](../../src/media/grade/renderer.ts) adds `crossOrigin="anonymous"` for off-origin URLs and the asset protocol answers the CORS header, which is why the grade renderer may read frames. The `protocol-asset` feature in `Cargo.toml` is what compiles the handler in at all. Decoding is WebView2's job: a valid `.mkv`/HEVC file can still show an error card — the Rust side ships bytes and never looks at them.

### The supervisor and the workers

[supervisor.rs](../../src-tauri/src/supervisor.rs) starts in `.setup()` (skipped under `BCV_WORKER_DISABLE=1`, in which case the handle is `None` and every worker command answers "disabled"). It builds a **table** of `WorkerSpec`s — what to run, with which arguments, in which folder, or the honest sentence why it cannot run — and spawns one `supervise` loop per row on its own thread with its own tokio runtime (`main()` stays synchronous).

| Worker id | Kinds its hello declares | What runs |
| --- | --- | --- |
| `media-worker` | `hashFile`, `probeMeta` | The Rust binary from `src-tauri/workers/media-worker/`, found next to the app exe (plain name, then `<triple>` name; in debug builds also `src-tauri/binaries/<triple>`). |
| `python-worker` | `pyInfo`, `probeAudio`, `peaks`, `transcribe` | A Python interpreter running `python/worker/broll_worker.py` with `-u`, cwd = the script's folder. |

The table holds no list of a worker's kinds: routing reads the hello (a comment at the top of `supervisor.rs` lists the Python kinds without `peaks`; the hello is the authority).

**Spawning.** `tokio::process::Command` with stdin, stdout and stderr piped, `PYTHONUNBUFFERED=1` and `PYTHONIOENCODING=utf-8` in the environment, and on Windows the creation flags `CREATE_NO_WINDOW` (no black console flashing per spawn in a release build) and `BELOW_NORMAL_PRIORITY_CLASS` (a model saturating every core never starves the page; a venv launcher's child inherits the class). The row goes to `starting` and the page gets `spawned {workerId, pid, restarts}`.

**The lines.** Both pipes are read as BYTES and decoded lossily (`next_lossy_line`: `read_until` a newline, drop NUL bytes, `from_utf8_lossy`): ONNX Runtime writes its Windows log lines to stderr as UTF-16, and tokio's `lines()` answered such a line with an error that the old loops took for the end of the stream — nobody drained stderr any more, the pipe filled, and the worker blocked forever on its next write (a transcription that never progressed). Now a line that is not UTF-8 is still a line; only a read of zero bytes is EOF.

**The loop.** Three helper tasks and one `select!`:

```text
 stderr ──▶ a 40-line tail ring, read lossily  (the honest "why" when it crashes)
 stdin  ◀── its own writer task                (a full pipe can never block the watchdog)
 select! {
   a stdout line   → heartbeat: last_beat = now; if flagged unresponsive → "responsive"
                     hello:     kinds + version into the row, state "running", forwarded
                     result:    the task leaves the taskId → worker map, forwarded
                     started / progress / log: forwarded
                     EOF:       the process is going down → reap it
   a ctl message   → Line(s): write to stdin       Kill: manual_kill = true, kill_tree (Windows: taskkill /T), start_kill()
   the watchdog    → every 500 ms: silent > 1500 ms and not yet flagged → "unresponsive"
   child.wait()    → the exit code
 }
```

**Crash verdict and restart.** On exit the metrics task stops, every task that worker held is dropped from the map, `restarts` grows. A *manual* kill resets `strikes` to 0; a real crash adds one. `restart_verdict` says yes while `strikes <= 3` (or always for a manual kill); `backoff_for` waits 200 ms for a manual kill, else 0.5 / 2 / 8 s by strike count (clamped). The page gets `crashed {code, stderrTail, willRestart, restarts}` and, on the fourth strike, `dead`. The loop drains stale ctl messages before each respawn so a Kill clicked during the backoff never murders the fresh child.

**Routing.** `worker_task {taskId, kind, payload}` asks `route_kind`: the worker whose hello listed the kind; until a hello has landed, the media worker's two kinds go to it (`LEGACY_MEDIA_KINDS`). The line `{"type":"task",…}` goes to that worker's stdin and `tasks[taskId] = workerId`. `worker_cancel {taskId}` looks the task up and writes `{"type":"cancel",…}` to the holder (answers `false` for a task it does not know). `worker_kill {workerId}` sends `Ctl::Kill`. `get_worker_info` serves the table: `running` means *the supervisor is enabled* (false only under the env flag) and every row carries its `reason`, so a missing binary is never blamed on the flag.

**Metrics.** A task per spawn asks `sysinfo` once a second for that pid's CPU and RSS and emits `worker://metrics {workerId, pid, cpu, rssBytes, uptimeMs}` — straight to the Processes store, never through the hub.

**App exit.** Nothing special for the workers. A worker reads stdin in a loop; when the app dies the pipe closes, the read returns EOF and the worker exits itself. No orphans, no shutdown pass in `main()` (the close handshake waits for the page's save, not for the workers).

### The NDJSON wire

[src/kernel/protocol/worker.ts](../../src/kernel/protocol/worker.ts) is the **authority**: zod schemas for every line, one JSON object per line.

| Direction | Line | Fields |
| --- | --- | --- |
| worker → supervisor | `hello` | `workerId`, `kinds[]`, `pid`, `version` |
| worker → supervisor | `heartbeat` | `ts` (every 500 ms, from its own thread) |
| supervisor → worker | `task` | `taskId`, `kind`, `payload` |
| worker → supervisor | `started` | `taskId` — optional: the worker took the task off its queue and is running it now |
| worker → supervisor | `progress` | `taskId`, `pct?`, `note?` |
| worker → supervisor | `result` | `taskId`, `ok`, `value?` or `error {code, message, detail?}` — exactly once per task |
| worker → supervisor | `log` | `level`, `text` (a worker has no console in release) |
| supervisor → worker | `shutdown` | — |
| supervisor → worker | `cancel` | `taskId` — the worker answers that task with a `CANCELLED` result |

What the page receives as the Tauri event `worker://event` is `SupervisorEventSchema`: the forwarded `hello` / `started` / `result` / `progress` / `log` plus the supervisor's own verdicts `spawned`, `unresponsive {missedMs}`, `responsive`, `crashed`, `dead`, `unavailable {workerId?, reason}`. `worker://event` and `worker://metrics` are **Tauri** event names on purpose — the kernel hub's `namespace.noun` rule refuses `://`, so supervisor traffic can never mix with app events. The one hub summary is `worker.statusChanged {workerId, state}`. The protocol file also holds the Python worker's kinds (`PYTHON_WORKER_KINDS`), its light lane (`PYTHON_LIGHT_KINDS`) and the `peaks` task and result schemas; [pythonModels.test.ts](../../tests/pythonModels.test.ts) pins the script's `KINDS` / `LIGHT_KINDS` to them.

Two tests keep the Rust side honest against the zod authority: [workerRustShapes.test.ts](../../tests/workerRustShapes.test.ts) greps every `json!({…})` literal in `supervisor.rs` and the media worker for keys the schemas do not know, and [workerBridge.ts](../../src/platform/workerBridge.ts) `safeParse`s every event, dropping an off-protocol payload with a console warning instead of handing it to the client.

### The page side of the workers

- [workerBridge.ts](../../src/platform/workerBridge.ts) — the only worker file that imports `@tauri-apps`: `createTauriWorkerTransport()` (listen to `worker://event`, `submit` = `invoke("worker_task")`, `cancel` = `invoke("worker_cancel")`), `onWorkerMetrics`, `getWorkerInfo`, `killWorker`.
- [client.ts](../../src/kernel/workers/client.ts) — a pure task client with the transport **injected** (the kernel imports no Tauri; [kernelImports.test.ts](../../tests/kernelImports.test.ts) enforces it). A state machine per worker (`state(workerId)`, `available(workerId)`, and `workerFor(kind)` from the hellos seen): `starting` → `available` on hello; `crashed` rejects that worker's in-flight tasks with `WORKER_GONE` and waits for the restart's hello; `dead` / `unavailable` make callers fall back. `request(kind, payload, { timeoutMs, onProgress, onStarted, signal })` correlates by `taskId`, defaults to a 30 s timeout, caps 64 tasks in flight (`WORKER_BUSY`), cancels a timed-out task on the worker too, and turns an aborted signal into a `cancel` line plus a `CANCELLED` rejection. `onStarted` fires at most once per task (a repeated or late line is ignored) and never settles anything; a worker that never sends the line (the media worker) still resolves. `hashFile` checks that the answer is a 64-hex digest.
- [wiring.ts](../../src/worker/wiring.ts) — `startWorkerBridge()` (the last boot step, a no-op in the browser) marries the transport to the client, feeds the Processes store, narrates every lifecycle event to the Terminal under the `worker` tag (one error line per crash, the stderr tail as its detail; `result` / `started` / `progress` are the client's to correlate and say nothing), emits `worker.statusChanged`, and **seeds** from `get_worker_info` through a tee'd transport: a worker that said hello before the page listened is re-synthesized as a hello; a hollow row (spawned, no hello yet) is not — the client must never go "available" with zero kinds.
- [workersStore.ts](../../src/worker/workersStore.ts) — the process table the Processes tab's Workers section ([ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx)) renders: id, kinds, pid, state pill, CPU, RSS, restarts, uptime, a Kill button that dispatches `worker.kill` ([defs/worker.ts](../../src/commands/defs/worker.ts), agent-visible, `NOT_AVAILABLE` in the browser). A run that rides a worker names its lane (`worker:python-worker`), so the Processes row of a task behind a busy worker reads "Queued · 1 ahead" (the one status presentation, `runStatusPresentation`).

### Life of "the Library fingerprints a file through the worker"

```text
 1. library.scan runs (a cancellable kernel run in Processes)
 2. libraryStore.runScan builds ScanOptions.hashPath = client.hashFile when
    kernel.workerHash is ON and client.available("media-worker")
 3. libraryFs.scanRoot: for each file → opts.hashPath(abs, size)
 4. client.request("hashFile", {path, size})  →  invoke("worker_task")
 5. supervisor: route_kind("hashFile") → media-worker → its stdin
 6. media-worker: hash_file(path, size) → {"type":"result","ok":true,"value":{"hash":…}}
 7. supervisor: forwards as worker://event → the client resolves the promise
 8. on WORKER_GONE / any error: opts.onHashFallback → fingerprintPath(abs, size)
    in the page — the SAME digest, the slower lane (I1)
 9. while the run rides the worker, runScan listens to worker.statusChanged and
    sets RunRecord.unresponsive on its own run (a FLAG, never a status)
```

The run reports `done` even when the worker died mid-scan and the page finished the job: the digests are identical, so calling a completed scan "interrupted" would lie to the history.

### The media worker: hashing with byte-for-byte parity

[media-worker/src/main.rs](../../src-tauri/workers/media-worker/src/main.rs) prints `hello`, beats every 500 ms from its own thread (the stdout lock covers write + flush, so lines never interleave), answers `task` lines and exits on `shutdown` or stdin EOF. It answers a task at once, so it sends no `started` line. `probeMeta` answers `{notImplemented: true}` — a reserved slot. `hash_file(path, size)` must equal the page's `fingerprintPath` in [libraryFs.ts](../../src/plugins/library/libraryFs.ts) **byte for byte**:

```text
 digest = SHA-256( head ‖ tail ‖ size as 8 bytes big-endian )
   head = the first min(128 KB, size) bytes
   tail = ONLY when size > 128 KB: the last 128 KB
          (between 128 KB and 256 KB head and tail overlap — hash the overlap twice, never dedupe;
           at or under 128 KB the tail is EMPTY — the head is hashed once)
   size = the CALLER's declared size (the stat), even when the file is shorter:
          short reads truncate, never zero-pad, and the declared size is still encoded
```

A missing `size` in the payload is `BAD_PAYLOAD`, never a default of 0 — a well-shaped digest no page run could produce would silently fork item identity. Six digests are pinned as literals in **both** languages — five sizes bracketing the 128 KB boundary and one lying-size case — in the crate's `#[test]`s and in [workerHash.test.ts](../../tests/workerHash.test.ts) / [libraryFsFallback.test.ts](../../tests/libraryFsFallback.test.ts). Change one side alone and a test goes red.

### The Python worker and how Rust finds the interpreter

[broll_worker.py](../../src-tauri/python/worker/broll_worker.py) (version `0.2.0`) speaks the same wire: hello in milliseconds, a heartbeat thread, and **two runner threads**, each taking tasks one at a time from its own queue:

```text
 stdin line "task" ──▶ kind in LIGHT_KINDS (pyInfo, probeAudio, peaks)? ──▶ the LIGHT queue ──▶ light runner
                    └▶ otherwise (transcribe)                          ──▶ the HEAVY queue ──▶ heavy runner
 a runner:  task = queue.get()
            cancelled while it waited?  → result CANCELLED, never started
            else                        → {"type":"started","taskId"} → run it → result (exactly once)
 stdin line "cancel" ──▶ the task's flag is set (either lane); a transcription checks it between
                        segments, a waveform every 64 decoded audio frames
```

The heartbeat never stops while a model loads, and a waveform (`peaks`: PyAV streams the first audio track as mono floats at 2 kHz and folds every sample into its time bucket, so the whole file is never held in memory) never waits behind a transcription that may run for hours. Heavy imports (torch, faster-whisper, Demucs) happen **inside** a task, so a missing package fails one task with an install hint instead of killing the worker. Long stages tick a `progress` line every 2 s (a model download reports bytes of the expected size). The worker lowers its own priority class, caps its maths at half the logical cores minus one (`THREADS`, exported to OMP / MKL / CTranslate2), reconfigures stdout to UTF-8 (a pipe on Windows defaults to the locale code page), and on Windows **polls** stdin (`PeekNamedPipe` every 15 ms + `ReadFile` of what is there) — a blocking stdin read in any thread blocks C-extension DLL loads in every other thread, and the first numpy import would wait for a line that never comes.

**Discovery is Rust's job.** `python_roots` lists, in order: the app exe's folder, the app's resource folder, and (debug builds only) the repo's `src-tauri`. `find_python_script` wants `python/worker/broll_worker.py` under one of them; `find_python_exe` wants `python/.venv/Scripts/python.exe` under one of them, else the file `PYTHON_WORKER_EXE` names. **Never a bare `python` on PATH** (an unknown interpreter with unknown packages is not a worker) and **never a path the page names** (C23). A missing venv makes the row `unavailable` with the sentence "run `scripts/setup-python.mjs`", and the model nodes refuse with the same sentence. [setup-python.mjs](../../scripts/setup-python.mjs) creates the venv from [requirements.txt](../../src-tauri/python/requirements.txt) (`--cuda` swaps in the CUDA torch wheels). The venv is not bundled: torch and the Whisper weights are gigabytes and hardware-specific.

The consumers on the page:

- [python-models/executor.ts](../../src/plugins/python-models/executor.ts) writes a generated clip **once** to `$APPDATA/python-models/<nodeId>.<ext>` so the worker has a path (an asset's own file is read in place), then `request("transcribe", …, { timeoutMs, signal, onStarted, onProgress })`. Its run opens queued in the lane `worker:python-worker` and calls `run.started()` from `onStarted` (a worker that never sends the line starts the run with its first progress); while it waits or runs, the executor mirrors `worker.statusChanged` for `python-worker` onto the run's unresponsive flag.
- The waveform job ([peaksJob.ts](../../src/media/jobs/peaksJob.ts)) asks the `peaks` kind for a disk file, with a 300 s timeout (`PEAKS_WORKER_TIMEOUT_MS`), validates the answer against the protocol's schema, and keeps the result as a `peaks:` record; a disk file deferred while the worker was down is asked again when the worker reports running.

### The gateway server

[gateway.rs](../../src-tauri/src/gateway.rs) is an `axum` server that lives inside the app process. `start(app)` runs in `.setup()`: under `BCV_AGENT_DISABLE=1` it manages a `None` handle and returns; otherwise it binds `127.0.0.1` on `BCV_AGENT_PORT` or 8517, trying the next nine ports on conflict, with a synchronous `std` bind so `get_agent_info` can answer immediately. It mints the token (`uuid v4`), manages `Shared { token, port, running, pending }`, and hands the listener to a thread that owns a tokio runtime. If `serve` ever returns, `running` flips false so Settings never shows a dead port.

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /health` | none (origin-checked) | `{ok, app, version, mcp: "/mcp"}` — the one open route; leaks nothing else. |
| `POST /mcp` | bearer + origin | MCP over streamable HTTP. Rust owns the JSON-RPC envelope: it answers `initialize` (the newest revision in `PROTOCOL_VERSION`, echoing an older one from `KNOWN_VERSIONS` when asked, with a fresh `Mcp-Session-Id` header that names the connection) and `ping` itself, acknowledges a notification (no `id`) with `202`, refuses batches (`-32600`), and forwards `tools/list` and `tools/call` to the page. A tool failure rides *inside* the result with `isError: true`; only transport trouble becomes a JSON-RPC error (`-32001`, its `data` the agent error shape: `meaning`, `next`, `charged`). |
| `POST /rpc` | bearer + origin | The curl door: `{method, params?}` in, the page's raw `{ok, value}` / `{ok: false, error}` out, no envelope. A forward failure is `200` with `ok: false` and code `TIMEOUT`, `EMIT_FAILED` or `BUSY`. |

`authorized` splits `Authorization` on the first space, accepts the scheme case-insensitively (RFC 7235) and compares the token with `ct_eq` (a constant-time XOR fold). `origin_ok` passes requests with no `Origin` (CLI clients) and otherwise demands an exact host among `127.0.0.1`, `localhost`, `::1`, `tauri.localhost`, `asset.localhost` or the `tauri://` scheme — exact, because a prefix check lets `http://localhost.evil.com` through.

**Forwarding.** `forward(method, params, session)` refuses past 256 pending calls (`BUSY`), makes a `reqId`, parks a oneshot sender in `pending`, emits the Tauri event `agent://request {reqId, method, params, session}` (`session` = the call's `Mcp-Session-Id` header, letters, digits, `-` and `_` up to 128 characters, else `null`; a name, never a credential — the bearer and origin checks are the same for every session), and awaits the receiver for 30 s. A `PendingGuard` removes the map entry in its destructor — the only cleanup that still runs when the HTTP client disconnects and axum drops the handler future mid-await. The page answers with `invoke("agent_response", {reqId, result})`; an unknown `reqId` (the timeout already fired) is ignored.

**The other two commands.** `get_agent_info` returns `{running, port, token}` — the **only** place the token leaves Rust, as a plain invoke result, never an event or a log line. `agent_selftest` performs the "Check gateway" probe in Rust: a loopback `GET /health` with a 3 s limit. It runs in Rust because a page `fetch` to `127.0.0.1` is cross-origin (the page is `tauri.localhost`) and the gateway sends no CORS headers, so the browser would report failure against a healthy server.

### The page side of the gateway: life of "an agent calls a tool"

```text
 Claude Code:  POST /mcp  {jsonrpc, id, method:"tools/call", params:{name:"dispatch", arguments:{…}}}
   gateway.rs  origin ok? bearer ok? → forward("dispatch", arguments, session)
               emit("agent://request", {reqId, method:"dispatch", params, session})   … waits ≤ 30 s
   ─────────── Rust │ ──────────────────────────────────────────── page ───
   agentBridge.ts   listen("agent://request") → cb(payload)
   kernel/agent/bridge.ts (pure router, transport injected)
        guarded tool and no project open? → {ok:false, error:{code:"NO_PROJECT"}}
        run the tool with a 25 s cut-off (under Rust's 30 s)
        EXACTLY ONE response per request → transport.respond(reqId, body)
   agent/tools.ts   dispatch → the role, agentVisible, the project rule, then
                    kernel.dispatch(name, params, {source:"agent", agent:{session, role}})
                    a non-agentVisible command → FORBIDDEN; reads touch stores directly
   agentBridge.ts   invoke("agent_response", {reqId, result})
   ─────────── page │ ──────────────────────────────────────────── Rust ───
   gateway.rs       the oneshot resolves → call_result(v) → {jsonrpc, id, result:{content:[…], isError?}}
```

[agent/wiring.ts](../../src/agent/wiring.ts) is where the injected transport ([agentBridge.ts](../../src/platform/agentBridge.ts)) meets the pure router ([kernel/agent/bridge.ts](../../src/kernel/agent/bridge.ts)) and the sixteen tools ([agent/tools.ts](../../src/agent/tools.ts)). It is the boot step right after `initApp`, so tools see a booted app, and it logs each call to the Terminal as *name, outcome, duration* only — never params, never the token. The `get_terminal` tool reads the Terminal's log service (`termLog`), and the `undo` tool dispatches `history.undo`, which follows the user's active key surface. Settings → Agent ([AgentSection.tsx](../../src/plugins/settings/AgentSection.tsx)) shows the token, a ready `claude mcp add` snippet and the Check button. The handbook page [agent-gateway.md](../handbook/agent-gateway.md) lists the tools.

### The rest of the platform seam

[platform.ts](../../src/platform/platform.ts) is the one file the ordinary app code uses for Tauri:

- `isTauri` — `"__TAURI_INTERNALS__" in window`. Every desktop-only feature branches on it and has a browser stand-in.
- `onAppCloseRequested(beforeClose)` — the page half of the close handshake (above): listens to `app://close-requested`, runs `beforeClose`, then always invokes `app_close_ready`. A no-op in the browser.
- `statFile(path)` — one plugin-fs `stat`; `null` in the browser or on failure.
- `toMediaSrc(path, ephemeral)` — the asset URL, or the blob URL as-is.
- `pickMediaFiles()` — the native multi-file dialog with a media filter; in the browser a hidden `<input type="file">`. Browser picks become session blob URLs registered with the URL cache as foreign (`platform.drop`) and never revoked (the URL *is* the path).
- `listenForOsFileDrops(cb)` — `getCurrentWebview().onDragDropEvent`, converting Tauri's physical position to CSS pixels by `devicePixelRatio`; in the browser, HTML5 `drop` on the window. The `disposed` flag covers an unsubscribe that lands before `listen` resolves — the shape every bridge copies.
- `filterMedia(files)` — keeps media files and counts the ignored ones.

Two more page-side doors sit outside `platform.ts` by design: [settingsWiring.ts](../../src/state/settingsWiring.ts) hands `invoke` into `createTauriSecretStore` ([secrets.ts](../../src/kernel/services/secrets.ts)) so the kernel's secret service reaches the keychain without importing Tauri (the browser gets an IndexedDB store that warns it is not a keychain); [uiScale.ts](../../src/shell/uiScale.ts) calls `getCurrentWebview().setZoom` and records how the scale was applied (`webview`, `css` or `none`), because the WebView's zoom is already inside `devicePixelRatio` while a CSS zoom is not — the picture tiers count device pixels from it. The installed-plugins loader ([tauriFs.ts](../../src/plugins/installed/tauriFs.ts)), the Library, the exporter and the prompts store import plugin-fs / plugin-dialog directly, each inside its own plugin folder and behind `isTauri`.

### Boot order

`BrollCanvasApp.tsx` installs, at module load and before React mounts, the log bridge, the core key surfaces and the key router, and the zoom guard; then it runs the boot steps in order: settings, theme, installed plugins, plugins, `initApp` (whose first acts are `armUiScale()` — so nothing paints at the wrong size — and `armSaveFlushes()`, which arms the close handshake's page half), then `startAgentBridge`, then `startWorkerBridge`. Each step is contained — a failing step logs to the Terminal and boot continues. Both bridges are no-ops in the browser.

## Decisions

### The host

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Rust side is thin: window, dialogs, fs behind the ACL, the keychain, the supervisor, the gateway, the close handshake. All logic lives in the page. | One language for the product logic; Rust changes need `cargo` and a security look, so they stay rare and reviewable. | A fat Rust host (probing, thumbnails, storage in Rust). |
| Release builds are GUI-subsystem programs with no console; Rust never logs to stdout. Narration happens in the page from forwarded events. | A console window behind the app is unacceptable; a log nobody can see is worthless. | `println!` diagnostics; a log file nobody reads. |
| The app is a cargo workspace whose second member is the media worker. | One lockfile and one `cargo check / clippy / test` gate cover both; the worker rides the same toolchain. | A standalone crate with its own lockfile. |
| Any commit touching Rust runs `cargo check && cargo clippy -- -D warnings && cargo test` by hand (`scripts/verify.sh` runs them for the workspace); the pre-commit hook stays JS-only. | A per-commit cargo run takes minutes and would make every JS commit slow. | Cargo in the pre-commit hook. |
| Secrets live in Windows Credential Manager under `bcv/<pluginId>` through four `secret_*` commands; the `entry` guard refuses any other service name. `keyring` is compiled with `windows-native`. | A plugin's key must not be readable by other programs' names, and `keyring` without a platform feature silently persists nothing. | Secrets in IndexedDB on the desktop; an unscoped service name. |
| The page never reads the environment; the only environment variables that matter are read by Rust (`BCV_AGENT_PORT`, `BCV_AGENT_DISABLE`, `BCV_WORKER_DISABLE`, `PYTHON_WORKER_EXE`). | A page that can read env vars leaks whatever a user exported; declared secrets replace it. | A Rust command that reads one allow-listed environment variable for the page. |
| `secret_get` answers `None` for a missing entry and `secret_delete` of a missing entry succeeds. | The page must not treat "not set yet" as a failure; boot never blocks on the keychain. | Errors for absent entries. |

### The close handshake

| Decision | Why | What we rejected |
| --- | --- | --- |
| Closing the main window is a Rust handshake (`closing.rs`): `prevent_close`, emit `app://close-requested`, destroy the window when the page answers `app_close_ready` or after a 4 s grace. | WebView2 does not reliably run `pagehide`, let alone finish an asynchronous IndexedDB write, while its window closes; without the handshake the last edit before a close could be lost. | Relying on `pagehide` alone; a page-side `onCloseRequested` handler, which needs the window-destroy permission in the capability file (a security-posture change). |
| The page's answer comes after the save scheduler's flush, in a `finally`: a failed save is logged to the Terminal and never keeps the window open. | Closing is the user's decision; a broken save must be visible, not a trap. | Refusing to close on a failed save. |
| The grace is 4 s (`CLOSE_GRACE`, a Rust test keeps it between 1 and 10 s); an emit that fails releases the window at once. | A save of the open canvas takes milliseconds; a hung or not-yet-booted page must never make the app impossible to close. | Waiting forever for the page; no grace. |
| Only the `main` window's close is held, and a second close click while waiting is ignored (`CLOSE_ASKED`). | There is one app window; a second click must not ask the page twice or race the first answer. | Holding every window; re-asking on every click. |
| `app_close_ready` acts only on the main window and only while a close is being held; the first of {the answer, the grace} wins (`CLOSE_ALLOWED`). | The command must not be a way for page code to destroy the window at any other time; the two release paths must never double-destroy. | An unconditional `app_close_ready`. |
| The handshake is an app command plus an event the page listens to, so it needs no capability entry. | Capabilities gate plugin commands; listening is in `core:default`, and the app's own commands are ours by definition. | Widening the ACL for a close. |

### The window and its configuration

| Decision | Why | What we rejected |
| --- | --- | --- |
| The window opens maximized with a dark `backgroundColor`, and `index.html` paints a static splash. | No white flash and no empty window while the bundle loads. | A fixed-size first window; a splash drawn only by React. |
| `dragDropEnabled: true`, and therefore every in-app drag is a pointer drag with a ghost, never HTML5 drag-and-drop. | Native drop is the only way to get real file paths; on Windows it swallows HTML5 drag events inside the page. | HTML5 `draggable` (works in a browser tab only); turning native drop off (loses paths). |
| `zoomHotkeysEnabled: true` plus the page's own guards: `installZoomGuard()` prevents Ctrl + wheel outside the canvas, and the key router prevents Ctrl + = + - _ 0 and still routes them to the canvas's zoom. | WebView2 swallows touchpad pinches with pinch zoom off; with it on a pinch arrives as Ctrl + wheel and the canvas decides. The guards keep the page from ever zooming by accident, and only the router listens to keys. | A Rust `with_webview` hook setting `IsPinchZoomEnabled` (new direct dependencies); turning either half off alone; a key listener inside the zoom guard. |
| App shortcuts avoid the browser's accelerator chords (Ctrl+Shift+D and the like); the debug HUD is on F8. | With zoom hotkeys on, WebView2 keeps its own chords and they never reach the page. | Binding an app chord to an Edge accelerator. |
| The interface scale is the WebView's own zoom (`Webview.setZoom`, granted by `core:webview:allow-set-webview-zoom`); CSS `zoom` only in a browser; the store records which one was applied. | It scales text, icons and the canvas's DOM together while the canvas's own zoom stays; React Flow's pointer maths under a CSS-zoomed root is not something to trust; the picture tiers must know whether the scale is already inside `devicePixelRatio`. | Per-panel font settings; CSS `zoom` on the root inside Tauri. |
| `csp: null`. | The page loads Google fonts and calls provider APIs; a CSP is a documented hardening step, not a current rule. A future CSP needs only `script-src blob:` for installed plugins, because bundles import from blob URLs. | A CSP that lists every origin. |
| The asset scope is `**`. | "Drop clips from anywhere" needs any readable file to stream. | A folder allow-list (every new source folder would need a rebuild). |
| The one worker binary ships through `bundle.externalBin`; the Python worker script ships through `bundle.resources`; the venv is not bundled. | Tauri names, ships and renames an external binary itself; a script is a plain file; torch + weights are gigabytes and hardware-specific, so a bundle cannot choose. | PyInstaller one-file; bundling a CPU venv. |
| `scripts/build-worker.mjs` asks `rustc -vV` for the host triple and copies the release binary to `src-tauri/binaries/media-worker-<triple>.exe`. | A hard-coded triple mis-names the file on any other machine and fails `tauri build` with a bare ENOENT. | A hard-coded triple. |

### Permissions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The page can never run a program: no `shell` plugin, no `process` plugin, no `opener`, zero capability entries for spawning (C23). | A bug or an injected script in the page must not be able to launch anything. | `tauri-plugin-shell` for workers or hyperlinks. |
| Workers are spawned **from Rust** (`tokio::process`), which needs no capability entry at all. | Capabilities gate only page → Rust calls; a Rust-spawned process widens nothing the page can reach. | Spawning through a shell plugin the page calls. |
| The Python interpreter is discovered by Rust from fixed roots or `PYTHON_WORKER_EXE`; never a PATH `python`, never a path the page names. | A page-set interpreter path would be "the page runs a program"; a PATH python with unknown packages is not a worker. | A `python.interpreter` setting; `tauri-plugin-shell`. |
| Release builds look for the worker binary and the Python roots only inside their own install folder; the `src-tauri/binaries` and repo-root candidates are `#[cfg(debug_assertions)]`. | In a bundled install those relative paths escape the install directory, often to a user-writable root — a release must never execute a binary from outside its folder. | Canonicalize-and-verify at runtime (more code for the same guarantee). |
| `fs:allow-remove` is the only delete permission and is scoped to `$APPDATA/plugins/*` and `**`; uninstall tombstones when removal fails. | Uninstall must really delete a folder, and nothing else in the app deletes files; half-removed state must never linger. | An unscoped `**` remove; tombstone-only (the folder would linger for every user). |
| Read, stat, list, open/seek/read, write, copy, mkdir are `**`. | The Library scans any folder, the exporter writes anywhere the user picks, the fingerprint reads two slices of any file. | Per-folder scopes (a rebuild per new folder). |
| External links in docs copy to the clipboard instead of opening. | No `opener` permission exists and none is widened for a hyperlink. | Adding the opener plugin. |
| Installed plugin bundles are imported from a blob URL after reading them as text. | Origin-independent (dev, release, tests behave the same) and no code runs before consent. | `import(convertFileSrc(...))` through the asset origin. |

### Workers

| Decision | Why | What we rejected |
| --- | --- | --- |
| The wire is NDJSON over stdio and `src/kernel/protocol/worker.ts` is its authority; the Rust and Python sides mirror it. | Language-agnostic: a Rust binary and a Python script speak it to the same supervisor; a zod schema is testable in Node. | A Tauri plugin per worker; gRPC; a shared-memory scheme. |
| The first worker is a Rust binary in the workspace. | The toolchain that gates every commit builds it at ~1 MB; no JS-to-binary tooling exists here. | Node SEA (experimental, ~80 MB, a new toolchain). |
| A table of `WorkerSpec`s with one supervise loop each; tasks route by the kinds each hello declared (the media worker's kinds route to it until its hello lands). | One `worker_task` command serves every worker; the client never guesses a worker for a kind it has not seen; a new kind needs no Rust change. | A `workerId` parameter on every request; a kind list in Rust. |
| A worker may print `started {taskId}` when it takes a task off its own queue; the supervisor forwards it with one match arm; the client calls `onStarted` at most once and never settles a task on it; a worker without the line is started by its first progress. | A task behind a busy worker must read "Queued" in Processes, not "Running" from the moment it was submitted; the line is optional so the media worker (which answers at once) needs nothing. | Deriving "started" from the first progress inside the client (blurs the wire contract); a mandatory line. |
| A heartbeat every 500 ms; three missed beats flag `unresponsive`; beats resuming clear it. The flag is stored on the run that rides the worker (`RunRecord.unresponsive`), never a run status. | A hung worker must be visible without being killed; a freeze under a debugger is not a crash. Statuses stay six. | Killing on the first missed beat; a seventh status. |
| Crash → `crashed {code, stderrTail}` → backoff 0.5 / 2 / 8 s → three strikes → `dead` until the next launch. | A crash loop must stop; the last 40 stderr lines are the honest "why" in the Terminal. | Restarting forever; giving up on the first crash. |
| A manual Kill (and the shutdown) terminates the worker's whole process TREE on Windows (`kill_tree`: `taskkill /PID … /T /F`, no window), then the child itself. | The venv's `python.exe` is a launcher that runs the real interpreter as a child; killing the launcher alone left the interpreter alive, holding the GPU and the model, while the supervisor reported the worker dead and spawned a second one. | Killing the launcher only; resolving the real interpreter from `pyvenv.cfg` and spawning it directly. |
| Worker stdout and stderr are read as bytes and decoded lossily; a line that is not UTF-8 is a line, never EOF. | ONNX Runtime logs UTF-16 on Windows; the old `.lines()` loop ended on the first such line, stderr stopped draining and the worker blocked on a full pipe. | Trusting `lines()`; asking every library to log UTF-8. |
| A manual Kill resets the strike counter and respawns in 200 ms. | The user asking for a fresh process is not evidence of instability; counting kills would turn the restart button into a self-destruct. | Counting kills as strikes; a separate dead state for manual kills. |
| The stdin writer is its own task; the stdout reader, the watchdog and the ctl channel share one `select!`. | A write to a full pipe must never block the watchdog that exists to report a wedged worker. | Writing stdin inline in the loop. |
| Ctl messages queued during the backoff sleep are drained before each respawn. | A stale Kill would murder the fresh child; a stale task was already rejected `WORKER_GONE` by the client. | Replaying queued messages into the new child. |
| `spawned` is `starting`; only the hello says `running`; the seed never synthesizes a hello from a hollow row. | Kinds and version are unknown until the hello; a client marked available with zero kinds would route nothing. | Treating spawn as ready. |
| `get_worker_info.running` means *enabled*; every row carries a `reason`. | A missing binary must not be blamed on `BCV_WORKER_DISABLE`; the Processes row and the model nodes show the same honest sentence. | One conflated flag. |
| Workers exit themselves on stdin EOF; the app does nothing for them at exit. | The pipe closing when the parent dies ends the read loop; touching `main()`'s run loop for a shutdown pass risked the whole builder for a solved problem. | A `RunEvent::Exit` handler sending `shutdown` and sleeping. |
| Every worker spawns `BELOW_NORMAL_PRIORITY_CLASS` (and `CREATE_NO_WINDOW`); the Python worker sets the class on itself too and caps its maths at half the logical cores minus one. | A model saturating every core at the app's priority froze the page and the laptop; a console child of a GUI parent flashes a window per spawn in release. | Throttling inside the model loop; asking the user to close things. |
| Metrics come from `sysinfo` at 1 Hz per pid on `worker://metrics`, straight to the Processes store; `sysinfo` is pinned exactly (`=0.39.6`) with default features off and only `system` on. | Its API renames across minor versions; the `system` feature alone carries process CPU / RSS — no disks, network or components. | Floating the version; default features. |
| `worker://event` / `worker://metrics` are Tauri events; the one hub event is `worker.statusChanged`, which the log bridge skips. | The hub's name rule refuses `://` on purpose so supervisor traffic never mixes with app events; a 1 Hz metric would spam the action narration. | Hub events per heartbeat. |
| `cancel {taskId}` is on the wire; a timed-out task is cancelled on the worker too; an aborted signal cancels. | A transcription runs minutes; without cancel a timed-out task keeps the worker busy for a caller who gave up. | Killing the worker process to stop a task. |
| The client rejects a crashed worker's STARTED tasks with `WORKER_GONE` (the Library falls back per file to `fingerprintPath` — identical digest — and the scan run reports `done`), PARKS the tasks the worker had not started (no timer runs while it is down) and re-submits them, in order with a fresh timeout, on the restart's hello; the final crash rejects the parked ones too. | Byte-identical digests make a mid-scan fallback invisible in the data (I1); calling a completed scan interrupted would lie. | Failing the scan on worker loss; `interrupted` for a successful fallback. |
| A manual Kill rides the `crashed` event as `manual: true`; the page narrates it as a kill at warn level, never a crash error. | Kill is a restart button (the strike counter resets); the owner read "crashed" in the Terminal after pressing it and went looking for a bug. | A separate `killed` event (the restart policy and the row state are the same). |
| `hash_file` reproduces the page's fingerprint byte for byte, and six digests are pinned in both languages (five around the 128 KB boundary plus a lying-size case). | A worker that produced a different id for the same file would fork the Library; the fixtures are the drift gate. | Trusting a prose description of the algorithm. |
| A hashFile payload without `size` is `BAD_PAYLOAD`. | Defaulting to 0 yields a perfectly shaped digest no page run would produce — a silent identity fork. | A default size. |
| `probeMeta` is a stub answering `{notImplemented: true}`. | The protocol slot exists for ffmpeg-grade probing later; nothing consumes it. | Removing the kind. |
| The library hash lane is the setting `kernel.workerHash` (default on) with the in-page path as the fallback. | The browser build, a dead worker and a user preference all need the page path to keep working. | Worker-only hashing. |

### The Python worker

| Decision | Why | What we rejected |
| --- | --- | --- |
| Two runner threads: the heavy lane runs `transcribe` one at a time, the light lane (`LIGHT_KINDS` = `pyInfo`, `probeAudio`, `peaks`) runs its own tasks one at a time beside it; `PYTHON_LIGHT_KINDS` in the protocol is pinned to the script by a test. | A waveform or an environment check must never wait behind a transcription that can run for hours; one task per lane keeps memory predictable. | One queue for every kind; a thread per task. |
| The runner emits `started` right after it takes a task off its queue; a task cancelled while it waited is answered `CANCELLED` and never started. | The run moves to Running exactly when the work begins; running a task the client already rejected would only keep the worker busy. | Emitting `started` and letting the task's first cancel check stop it. |
| `cancel` reaches a task on either lane through its flag; a transcription checks it between segments, a waveform every 64 decoded audio frames. | Both are safe cut points; a long waveform of a long file must be stoppable too. | Killing the interpreter. |
| The `peaks` kind streams the first audio track as mono floats at 2 kHz into N max-abs buckets (640 by default) through PyAV, normalises the loudest to 1, and answers `hasAudio: false` for a file without sound. | The whole file is never held in memory, no ffmpeg is needed, and the answer matches the page's own fold, so a card cannot tell which maker drew its waveform. | Decoding the whole file in the page for every card. |
| Heavy imports (torch, faster-whisper, Demucs) happen inside a task. | The hello must arrive in milliseconds (the 1.5 s threshold), and a missing package should fail one task with an install hint, not the worker. | Importing at start. |
| Stdin is polled on Windows (`PeekNamedPipe` + `ReadFile` of the available bytes every 15 ms), never read blocking. | A blocking stdin read in any thread blocks C-extension DLL loads in every other thread; numpy's first import waited for a line that never came. | Pre-importing everything (fragile: CUDA DLLs load later); reading on the task thread. |
| Long stages tick a `progress` line every 2 s; a model download reports bytes of the expected size. | The kernel flags a run unresponsive after two silent minutes; a multi-gigabyte download is otherwise silent. | Raising the kernel's threshold. |
| The loaded Whisper model is cached between tasks; a different model / device / compute request drops it. | A reload costs seconds and gigabytes of reads. | Reloading per task. |
| stdout and stderr are reconfigured to UTF-8. | Under a pipe on Windows Python picks the locale code page, and a middle dot became bytes the supervisor could not decode. | ASCII-only notes. |
| The executor writes a generated clip once to `$APPDATA/python-models/<nodeId>.<ext>`; an asset's own file is read in place. | The worker needs a path; stored bytes have none; writing once keeps re-runs cheap. | Streaming bytes over stdin. |
| The worker's own `CANCELLED`, `NOT_FOUND`, `PY_ERROR` (with a traceback tail) and `UNKNOWN_KIND` codes ride the `result.error` slot. | The card and the run show the real cause, not "the worker failed". | A generic error. |

### The gateway

| Decision | Why | What we rejected |
| --- | --- | --- |
| The gateway ships default-on and binds `127.0.0.1` only; `BCV_AGENT_DISABLE=1` turns it off; `BCV_AGENT_PORT` moves it. | Plug-and-play for agents; nothing on the network can reach it. | A Settings toggle default off; binding `0.0.0.0`. |
| A per-launch `uuid v4` bearer on `/mcp` and `/rpc`, compared in constant time; `401` with `WWW-Authenticate: Bearer` otherwise. | The capability file grants the page wide file access, so the token is the single gate to every agent-visible command; rotating it bounds a leak to one session. | A fixed token in a config file; a plain string compare. |
| The token leaves Rust only as the `get_agent_info` invoke result and is shown only in Settings → Agent; `token` is a poisoned hub-event key (`assertPayloadSerializable` throws on it); the agent wiring logs name / outcome / duration only. | A token in an event, a log line or a snapshot would be readable by every plugin and by `terminal.read`. | Renaming the field to slip it past the guard. |
| `agent://request` is a Tauri event, never a hub event. | The hub's name rule refuses it and gateway traffic is not app state. | Renaming it to fit the hub. |
| `GET /health` is unauthenticated but origin-checked and reveals only name, version and the `/mcp` path. | MCP's one open route; a hostile page must not even fingerprint the port. | An open `/health` with state; an authenticated health route. |
| `origin_ok` matches hosts exactly (`127.0.0.1`, `localhost`, `::1`, `tauri.localhost`, `asset.localhost`, `tauri://`) and passes requests without an `Origin`. | A prefix check is the classic bypass (`http://localhost.evil.com`); CLI clients send no Origin. | `starts_with("http://localhost")`. |
| Rust owns the JSON-RPC / MCP envelope; the page owns the tools. `initialize` and `ping` are answered in Rust; batching is refused; a notification gets `202`. | The page should know nothing about MCP framing; the envelope is stable and testable in Rust. | Forwarding raw JSON-RPC to the page. |
| A tool failure rides inside the MCP result with `isError: true`; only transport trouble is a JSON-RPC error. | MCP semantics: an agent must see the app's error message as content. | Mapping every failure to a JSON-RPC error. |
| Forwarding is a oneshot per `reqId` with a 30 s timeout, a 256-call cap, and an RAII `PendingGuard` that removes the entry on every exit including a dropped future. | A disconnecting client makes axum drop the handler mid-await, skipping ordinary cleanup; an authenticated client must not fan unbounded calls into the page. | Cleanup after the await; no cap. |
| The page router answers every request exactly once, cuts a hung tool off at 25 s (under Rust's 30 s), and answers `NO_PROJECT` on guarded tools when no project is open (`get_state` and `tools/list` exempt). | The Rust oneshot must always resolve; an agent must always be able to orient. | Letting a hung tool time out in Rust; `NOT_AVAILABLE` for the no-project case. |
| The kernel router gets its transport injected (`src/kernel/agent/bridge.ts` imports neither `@tauri-apps` nor `src/platform`), mirroring `createTauriSecretStore(invoke)`. | The kernel folder rule; tests drive the router with fakes. | A Tauri import inside the kernel. |
| The "Check gateway" probe runs in Rust (`agent_selftest`, loopback GET, 3 s). | A page fetch to 127.0.0.1 is cross-origin and the gateway sends no CORS headers, so the browser always reported failure. | A page-side `fetch("/health")`. |
| `/rpc` exists beside `/mcp`. | curl and scripts want `{method, params}` in and the raw answer out, without an MCP client. | MCP only. |
| Agent reads bypass dispatch; agent mutations dispatch with `source: "agent"`; a non-`agentVisible` command is `FORBIDDEN` at the tool layer; a recipe replayed by an agent may hold only agent-visible steps. | Reads must not spam the action log; every agent mutation must wear the ⚡ badge; saved recipes must not be a side door. | Logging reads; trusting `agentVisible` as a hint. |
| `axum` is the only genuinely new crate; `tokio` and `uuid` are promoted from transitive dependencies with pinned features. | Tauri already compiles them; promoting costs nothing. | A second HTTP framework; a hand-rolled server. |

### The page side

| Decision | Why | What we rejected |
| --- | --- | --- |
| `platform.ts` is the one seam for ordinary Tauri use (including the close handshake's listener); the agent and worker bridges and the secret adapter are their own single files; plugins that need fs / dialog import them inside their own folder behind `isTauri`. | One place per concern to audit; the same page runs as a browser demo. | Tauri imports scattered through components. |
| Kernel code never imports `@tauri-apps`, React, zustand or a slice; `tests/kernelImports.test.ts` greps every runtime import. | The kernel is testable in Node and Tauri-optional (I1, C22). | Trusting review to catch it. |
| Every `listen()` subscriber keeps a `disposed` flag. | `listen` resolves asynchronously; an unsubscribe that lands first must still win. | Ignoring the race. |
| Browser drops become session blob URLs registered as foreign with the URL cache and never revoked. | The blob URL *is* the path for that session; revoking would break every later use. | Revoking on unmount. |
| The bridges are the last boot steps; `armUiScale()` and `armSaveFlushes()` are the first acts of `initApp`. | Tools must see a booted app; nothing should paint at the wrong scale; a close during the rest of the boot must still flush. | Starting the bridges first. |
| `worker.kill` and every agent tool answer `NOT_AVAILABLE` in the browser instead of throwing. | Desktop-only features feature-detect, never crash (I1). | A crash in Chrome. |

## Rules that must hold

- **I1** — the browser build keeps working: every Tauri door branches on `isTauri` with a stand-in; the bridges and the close listener are no-ops; hashing falls back to the page.
- **I2** — `npm run tauri dev` works: OS drop, the Import picker, asset-protocol playback.
- **I6** — the window's close flushes the open canvas's save through the handshake; `app_close_ready` answers only a held close of the `main` window; the grace stays short (1-10 s).
- **I11** — disk media streams through the asset protocol with Range requests and is never `fetch()`ed whole for display.
- **C23** — the gateway is `127.0.0.1` + bearer only; secrets never ride an event, a log or a snapshot; the ACL never widens for convenience; the page can never run a program — no shell / process plugin, workers spawned from Rust, Python discovered by Rust.
- **C22** — kernel code (the worker client, the agent router, the protocol) runs in Node without DOM or Tauri; `tests/kernelImports.test.ts` is the gate.
- The token travels only as the `get_agent_info` invoke result and the HTTP header; `token` stays a poisoned hub-event key.
- `src/kernel/protocol/worker.ts` is the wire's authority; `tests/workerRustShapes.test.ts` and the transport's `safeParse` catch a Rust drift; the Python script's `KINDS` / `LIGHT_KINDS` match the protocol (`tests/pythonModels.test.ts`).
- A worker task's run starts on the `started` line (or the first progress), never at submit.
- `hash_file` stays byte-identical to `fingerprintPath`; the six pinned digests live in both languages and change together or not at all.
- `unresponsive` is a stored run flag, never a run status; run statuses stay six.
- `agent://request`, `worker://event`, `worker://metrics`, `app://close-requested` are Tauri events, never hub events; the one hub summary of the workers is `worker.statusChanged`.
- A release build executes nothing from outside its install folder.
- Every worker spawns below normal priority with no console window.
- `zoomHotkeysEnabled`, `installZoomGuard()` and the key router's zoom-chord step are on together; never one without the others.
- A new worker = a workspace member (or a resource script) + a `WorkerSpec` row in `supervisor.rs` + `bundle.externalBin` / `resources` + the build script, speaking the existing wire. Never a shell plugin.
- Any Rust-touching commit runs the cargo gate by hand.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src-tauri/src/main.rs](../../src-tauri/src/main.rs) | The Tauri builder, the two plugins, the four keychain commands, the window-event hook, the invoke handler list. |
| [src-tauri/src/closing.rs](../../src-tauri/src/closing.rs) | The close handshake: `on_window_event`, `app_close_ready`, `CLOSE_GRACE`, its Rust test. |
| [src-tauri/src/gateway.rs](../../src-tauri/src/gateway.rs) | The axum server: port pick, token, auth, origin check, `/health` `/mcp` `/rpc`, forwarding with the oneshot map, `agent_response`, `get_agent_info`, `agent_selftest`, Rust unit tests. |
| [src-tauri/src/supervisor.rs](../../src-tauri/src/supervisor.rs) | The worker table, binary and Python discovery, the supervise loop, routing, `worker_task` / `worker_cancel` / `worker_kill` / `get_worker_info`, Rust unit tests. |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) | The window, the asset protocol scope, the bundle (targets, `externalBin`, `resources`). |
| [src-tauri/capabilities/default.json](../../src-tauri/capabilities/default.json) | The ACL for the `main` window. |
| [src-tauri/Cargo.toml](../../src-tauri/Cargo.toml) | The workspace and the app's dependencies with their reasons. |
| [src-tauri/build.rs](../../src-tauri/build.rs) | `tauri_build::build()`. |
| [src-tauri/workers/media-worker/](../../src-tauri/workers/media-worker/Cargo.toml) | The media worker crate; [src/main.rs](../../src-tauri/workers/media-worker/src/main.rs) holds `hash_file` and the parity fixtures. |
| [src-tauri/python/worker/broll_worker.py](../../src-tauri/python/worker/broll_worker.py) | The Python worker: the wire, the two runner lanes, stdin polling, `pyInfo` / `probeAudio` / `peaks` / `transcribe`. |
| [src-tauri/python/requirements.txt](../../src-tauri/python/requirements.txt) | faster-whisper, Demucs, torch, numpy. |
| [scripts/build-worker.mjs](../../scripts/build-worker.mjs) | Builds the media worker and places `binaries/media-worker-<triple>.exe`. |
| [scripts/setup-python.mjs](../../scripts/setup-python.mjs) | Creates `src-tauri/python/.venv` (`--cuda` for the CUDA torch). |
| [scripts/verify.sh](../../scripts/verify.sh) | The full gate including the worker build and the cargo workspace checks. |
| [src/kernel/protocol/worker.ts](../../src/kernel/protocol/worker.ts) | The wire authority: message, supervisor-event and metrics schemas, the Python kinds and light lane, the `peaks` schemas. |
| [src/kernel/workers/client.ts](../../src/kernel/workers/client.ts) | The injected-transport task client and per-worker state machine (`onStarted`, `onProgress`, cancel). |
| [src/platform/platform.ts](../../src/platform/platform.ts) | `isTauri`, `onAppCloseRequested`, `statFile`, `toMediaSrc`, `pickMediaFiles`, `listenForOsFileDrops`, `filterMedia`. |
| [src/state/controller.ts](../../src/state/controller.ts) | `armSaveFlushes` (hide, pagehide, the close handshake) and `saveNow`, the save scheduler's flush. |
| [src/platform/workerBridge.ts](../../src/platform/workerBridge.ts) | The Tauri worker transport, metrics listener, `getWorkerInfo`, `killWorker`. |
| [src/platform/agentBridge.ts](../../src/platform/agentBridge.ts) | The Tauri agent transport, `getAgentInfo`, `agentSelftest`. |
| [src/worker/wiring.ts](../../src/worker/wiring.ts) | `startWorkerBridge`, narration, the hub summary, the seed, `getWorkerClient`. |
| [src/worker/workersStore.ts](../../src/worker/workersStore.ts) | The Processes Workers table feed. |
| [src/kernel/agent/bridge.ts](../../src/kernel/agent/bridge.ts) | The pure agent router: one response per request, the 25 s cut-off, `NO_PROJECT`. |
| [src/agent/wiring.ts](../../src/agent/wiring.ts) | `startAgentBridge`: transport + tools + the terminal log line. |
| [src/agent/tools.ts](../../src/agent/tools.ts) | The sixteen tools. |
| [src/plugins/settings/AgentSection.tsx](../../src/plugins/settings/AgentSection.tsx) | Settings → Agent: token, snippet, Check gateway. |
| [src/plugins/processes/ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx) | The Workers section with Kill; the run rows ("Queued · N ahead") through `runStatusPresentation`. |
| [src/commands/defs/worker.ts](../../src/commands/defs/worker.ts) | `worker.kill`. |
| [src/kernel/services/secrets.ts](../../src/kernel/services/secrets.ts) | `createTauriSecretStore(invoke)` and the warned fallback. |
| [src/state/settingsWiring.ts](../../src/state/settingsWiring.ts) | Hands `invoke` to the secret store inside Tauri. |
| [src/shell/uiScale.ts](../../src/shell/uiScale.ts) | `kernel.uiScale` through `Webview.setZoom`, and how it was applied. |
| [src/canvas/useGestures.ts](../../src/canvas/useGestures.ts) | `installZoomGuard()` (the wheel half). |
| [src/shortcuts/route.ts](../../src/shortcuts/route.ts) | `isZoomGuardKey` (the keyboard half of the zoom guard). |
| [src/plugins/installed/tauriFs.ts](../../src/plugins/installed/tauriFs.ts) | The plugin loader's fs adapter (the scoped `remove`). |
| [src/plugins/library/libraryFs.ts](../../src/plugins/library/libraryFs.ts) | `fingerprintPath`, the scan with `hashPath` and the fallback, manifest IO. |
| [src/plugins/library/libraryStore.ts](../../src/plugins/library/libraryStore.ts) | `runScan`: the worker lane and the unresponsive flag on its run. |
| [src/plugins/python-models/executor.ts](../../src/plugins/python-models/executor.ts) | The transcribe request (`onStarted`, throttled progress, the unresponsive mirror) and the once-written clip. |
| [src/media/jobs/peaksJob.ts](../../src/media/jobs/peaksJob.ts) | The waveform job that asks the Python worker's `peaks` kind for a disk file. |
| [tests/workerHash.test.ts](../../tests/workerHash.test.ts), [tests/libraryFsFallback.test.ts](../../tests/libraryFsFallback.test.ts) | The parity fixtures on the page side. |
| [tests/workerRustShapes.test.ts](../../tests/workerRustShapes.test.ts) | The cross-language shape gate. |
| [tests/workerClient.test.ts](../../tests/workerClient.test.ts), [tests/workerWiring.test.ts](../../tests/workerWiring.test.ts) | The client state machine (including `onStarted`); the seed decision tree and narration. |
| [tests/pythonModels.test.ts](../../tests/pythonModels.test.ts), [tests/pythonTranscribeQueue.test.ts](../../tests/pythonTranscribeQueue.test.ts) | The script's kinds and light lane against the protocol; a transcription queued behind a busy worker until its `started` line. |
| [tests/agentBridge.test.ts](../../tests/agentBridge.test.ts) | Correlation, the 25 s timeout, `NO_PROJECT`, `FORBIDDEN`, the read/write split. |
| [tests/saveScheduler.test.ts](../../tests/saveScheduler.test.ts) | The flush the close handshake waits for. |
| [tests/kernelImports.test.ts](../../tests/kernelImports.test.ts) | The kernel folder rule. |
| [tests/secretsTauri.test.ts](../../tests/secretsTauri.test.ts) | The keychain adapter over a fake `invoke`. |
| [docs/handbook/workers.md](../handbook/workers.md), [docs/handbook/agent-gateway.md](../handbook/agent-gateway.md) | The user-facing pages (Docs Hub). |

## Things that trip people up

- **"Where is `lib.rs`?"** There is none. The Rust side is `main.rs` + `closing.rs` + `gateway.rs` + `supervisor.rs`.
- **Adding a plugin command without a capability entry** fails only at runtime ("not allowed by ACL") — the TypeScript compiles fine. Add the permission, rebuild, then use it.
- **Adding a Rust `#[tauri::command]`** needs an entry in `generate_handler![...]` but *no* capability entry. Forgetting the handler entry gives "command not found" at runtime.
- **Calling `app_close_ready` from page code does nothing** unless Rust is holding a close of the main window. It is an answer, not a door; there is no way for the page to close its own window.
- **The window took up to 4 s to close.** The page did not answer: it was still booting, or the save hung. Look for "save on close failed" in the Terminal on the next launch; the grace is what kept the app closable.
- **Calling `invoke` from the kernel** breaks `tests/kernelImports.test.ts`. Hand the function in (the secret store, the agent router and the worker client all take an injected transport).
- **A "Check gateway" fetch from the page** always fails: the page origin is `tauri.localhost`, the gateway sends no CORS headers. Use `agent_selftest`.
- **Putting the token anywhere but the invoke result** — a hub event with a `token` key throws; a log line with it would be readable by every plugin.
- **The word "sidecar."** Tauri's docs call an `externalBin` a sidecar; in this codebase the word means the Library's `.broll-library.json` manifest. Say *worker*.
- **`tauri dev` with no worker binary** shows an `unavailable` row that says "run scripts/build-worker.mjs" — the app keeps working, hashing in the page. Same for the Python worker and `scripts/setup-python.mjs`.
- **A transcription reads "Queued" for a while.** It is waiting behind another task in the heavy lane; its run starts on the worker's `started` line. A waveform request is never stuck behind it: the light lane runs beside.
- **Adding a Python kind** means adding it to `KINDS` (and to `LIGHT_KINDS` if it is short) in the script AND to the protocol's lists; `tests/pythonModels.test.ts` fails on a mismatch. A long kind on the light lane would block every waveform.
- **Naming the Python interpreter from the page** is not a shortcut, it is a C23 breach. Use `PYTHON_WORKER_EXE` for an unusual setup.
- **A blocking stdin read in a Python worker** hangs the first C-extension import on Windows. Keep `_stdin_lines`' polling reader.
- **A worker that prints anything non-JSON to stdout** breaks a line; the supervisor drops unparseable lines silently. Narrate with `log` lines, debug with stderr (it lands in the crash tail).
- **HTML5 drag-and-drop** works in a Chrome tab and silently does nothing in the app (native drop swallows it). Use a pointer drag with a ghost.
- **Binding an app shortcut to a browser accelerator** (Ctrl+Shift+D, Ctrl+Shift+N …): WebView2 keeps it and the page never sees the key.
- **Turning `zoomHotkeysEnabled` off** to fix an accidental zoom kills touchpad pinch. The guards are the fix, and they are already installed (the wheel in `installZoomGuard`, the keys in the router).
- **Expecting a `<video>` error to be a Rust bug** — the asset handler only ships bytes; codec support is WebView2's (some `.mkv`/HEVC files will not decode).
- **Testing a crash by killing the worker in Task Manager** counts as a real crash (a strike); the Processes Kill button does not.
- **Reading `get_worker_info.running` as "the worker runs"** — it means the supervisor is enabled. Read each row's `state` and `reason`.

## Terms for the glossary

- **Tauri** — the framework that wraps the page in a native window driven by a small Rust program.
- **WebView2** — the Edge/Chromium engine Windows ships; the page runs inside it.
- **invoke** — a page → Rust call that runs a `#[tauri::command]` and answers.
- **Tauri event** — a Rust → page push (`emit` / `listen`); distinct from the app's event hub.
- **capability file** — `capabilities/default.json`, the allow-list of plugin commands and their path scopes.
- **asset protocol** — Tauri's file server behind `convertFileSrc`; streams disk media to the page with Range support.
- **close handshake** — `closing.rs` + `onAppCloseRequested`: Rust holds the main window's close, the page flushes its save and answers `app_close_ready`, or the window closes after the 4 s grace.
- **externalBin** — a binary Tauri ships next to the app exe, named with the target triple.
- **worker** — a separate OS process spawned and watched by the Rust supervisor, speaking NDJSON over stdio.
- **supervisor** — `supervisor.rs`: the worker table, heartbeats, strikes, restarts, routing.
- **NDJSON** — one JSON object per line; the worker wire.
- **hello** — a worker's first line: id, version, kinds.
- **kind** — a task type name; tasks route to the worker that declared it.
- **`started` line** — a worker's optional "I took this task off my queue"; the run's move from Queued to Running.
- **light lane / heavy lane** — the Python worker's two runner threads: short kinds (`pyInfo`, `probeAudio`, `peaks`) beside the transcriptions.
- **heartbeat** — a 500 ms liveness line; three missed = unresponsive.
- **unresponsive** — a flag on a worker row and on the run riding it; never a run status.
- **strike** — one real crash; three strikes = dead until the next launch.
- **backoff** — the growing pause before a restart (0.5 / 2 / 8 s).
- **WORKER_GONE** — the client's rejection for tasks a crashed worker had STARTED (a task still waiting in its queue parks and goes in again after the restart).
- **fingerprint** — SHA-256 over a file's first 128 KB, last 128 KB and big-endian size; the Library's content id.
- **parity fixtures** — six digests pinned in Rust and TypeScript that prove `hash_file` equals `fingerprintPath`.
- **venv** — a private Python environment; Rust looks for `python/.venv` under fixed roots.
- **gateway** — the loopback HTTP server in `gateway.rs` that agents call.
- **MCP** — Model Context Protocol; how Claude Code discovers and calls the app's tools.
- **bearer token** — the per-launch password on `/mcp` and `/rpc`, shown only in Settings → Agent.
- **oneshot** — a single-use channel pairing one HTTP request with the page's one answer.
- **origin check** — exact-host matching of the `Origin` header; defeats DNS rebinding.
- **agent://request** — the Tauri event carrying a forwarded call `{reqId, method, params, session}` to the page.
- **injected transport** — the Tauri calls handed into kernel code so the kernel never imports Tauri.
- **platform seam** — `src/platform/platform.ts`, the one file ordinary code uses for Tauri, with browser stand-ins.
- **isTauri** — `"__TAURI_INTERNALS__" in window`; the branch every desktop-only feature takes.
- **keychain** — Windows Credential Manager behind the `secret_*` commands, service `bcv/<pluginId>`.
- **zoom guard** — `installZoomGuard()` (the wheel) plus the key router's zoom-chord step (the keys): the page never zooms even though WebView2's zoom hotkeys are on.
- **C23** — the security corner case: loopback + bearer, secrets nowhere visible, the ACL never widens, the page never runs a program.
