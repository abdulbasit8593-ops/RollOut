---
name: bcv-handbook-workers
description: OS workers — the table of worker processes (the Rust media-worker and the Python model worker), the Rust supervisor (heartbeats, crash restarts, kinds routing, cancel, metrics, priority), the NDJSON protocol, the Python interpreter discovery and setup, the byte-for-byte hash parity story, the kernel.workerHash flag and the webview fallback, worker.kill and the Processes Workers section; use when a worker row looks wrong, when adding a worker or a task kind, or when a model node cannot run.
---

# OS workers

## Purpose

A **worker** is a separate helper program the app runs beside itself: a real operating-system process with its own memory and its own CPU time. Workers exist because performance is the core requirement — heavy work (hashing a library of files, running a speech model for minutes) must never freeze the picture. If a worker crashes, the app does not; if it hangs, the app says so; if it is missing, the app carries on with an in-page fallback.

The goal is Blender's rule: the picture stays responsive whatever the maths is doing, and the Processes tab always tells the truth about what runs, at what cost, and why something is not running.

We achieve it with a **supervisor** in the app's Rust process (`src-tauri/src/supervisor.rs`) that spawns every worker FROM RUST — so the webview never gains the ability to run programs (C23) — watches a heartbeat, restarts crashes with growing pauses, and forwards each worker's lines to the window. Workers speak one language-agnostic wire: **NDJSON** (one JSON object per line) over stdin / stdout, whose authority is the zod schema in `src/kernel/protocol/worker.ts`. Two workers ship: `media-worker` (Rust, file fingerprints) and `python-worker` (a Python interpreter running the model script). Tasks are routed by the *kinds* each worker declares in its `hello` line, so a new local model is a new kind plus a card, not a new plumbing.

The word "worker" never means the Library's `.broll-library.json` metadata file — that one is a *sidecar* in this codebase.

## The pieces

- **The media-worker binary** (`src-tauri/workers/media-worker/`, a Rust cargo-workspace member): prints `hello` when it starts, a `heartbeat` every 500 ms from its own thread, `result` lines answering tasks, `log` lines for the Terminal — and reads `task` / `shutdown` lines from stdin. It exits by itself when the app dies (its stdin pipe closes), so there are no orphan processes.
- **The Python worker** (`src-tauri/python/worker/broll_worker.py`, a bundle resource) speaks the same wire from Python: `hello`, a heartbeat thread, two runner threads — the HEAVY lane (`transcribe`, one task at a time) and the LIGHT lane (`LIGHT_KINDS` = `pyInfo`, `probeAudio`, `peaks` — `PYTHON_LIGHT_KINDS` in the protocol, one task at a time beside it, so a waveform never waits behind an hour-long transcription), a `started` line when a runner takes a task off its queue (a task cancelled while it waited is answered `CANCELLED` and never started), `cancel` honoured on either lane between transcription segments and between decoded audio frames, exit on stdin EOF or `shutdown`. The `peaks` kind (`{path, buckets?}` → `{peaks, durationSec, hasAudio}`, `PeaksTaskPayloadSchema` / `PeaksResultSchema`) streams the first audio track through PyAV as mono float at 2 kHz and folds every sample into the 640 max-abs buckets its time falls in — the file is never held in memory, so a four-hour clip is fine; the app's `peaks` job persists the answer (media plane).
- **The supervisor** (`src-tauri/src/supervisor.rs`, started from `.setup()` after the gateway): runs ONE supervise loop per `WorkerSpec` (the executable, its arguments, its working directory — or the honest reason it cannot run). It spawns the process with `tokio::process` — capabilities gate only webview→Rust calls, so this needs **zero** entries in the capability file. It watches the heartbeat (3 missed beats = 1.5 s of silence = **unresponsive**, a flag that clears when beats resume), keeps the last 40 stderr lines (both pipes are read as bytes and decoded lossily — ONNX Runtime logs UTF-16 on Windows, and a line that is not UTF-8 must be a line, never the end of the stream, or the pipe fills and the worker blocks), and on exit reports **crashed** with the exit code and that stderr tail — then restarts with growing pauses (0.5 s, 2 s, 8 s). Three crashes = **dead** until the next launch. A manual Kill terminates the worker's whole process tree (the venv's `python.exe` is a launcher whose child is the real interpreter), resets the strike counter and revives after 200 ms: kill is a restart button, not a funeral. On Windows every worker is spawned with `CREATE_NO_WINDOW` (no console flashes in release builds) and `BELOW_NORMAL_PRIORITY_CLASS` (a model saturating every core must never starve the webview; the venv launcher's real interpreter inherits the class).
- **The webview client** (`src/kernel/workers/client.ts`, transport injected like the agent bridge — `src/platform/workerBridge.ts` is the only worker file touching Tauri): keeps a small state machine PER WORKER (`starting` / `available` / `unavailable` / `dead`), remembers which worker declared which kind, correlates tasks by id, rejects THAT worker's in-flight tasks with `WORKER_GONE` on a crash, and answers `available(workerId)` so callers can fall back. `request(kind, payload, { timeoutMs, onProgress, onStarted, signal })` gives a task its own timeout (default 30 s — a transcription sets minutes), streams the worker's progress lines, calls `onStarted` at most once when the worker's `started` line arrives, and cancels on the worker when the signal aborts; `cancel(taskId)`; `workerFor(kind)`; at most 64 tasks in flight (`WORKER_BUSY`). Supervisor traffic rides the Tauri events `worker://event` / `worker://metrics` — never the kernel hub (its naming rule refuses `://`); the one hub-visible summary is `worker.statusChanged { workerId, state }`.
- **The wiring** (`src/worker/wiring.ts`, booted by the app shell; a no-op in the browser, I1): marries the transport to the client, narrates every lifecycle event to the Terminal under the tag `worker` (one error line per crash with the stderr tail as the detail), feeds the Processes store (`src/worker/workersStore.ts`), and seeds the table from `get_worker_info` so an event that fired before the window listened is not lost.
- **The Processes tab** has a **Workers** section: one row per worker (its task kinds on a sub-line), pid, state, CPU, RSS (memory), restarts, uptime, and **Kill** (the `worker.kill` command, agent-visible). Metrics arrive at 1 Hz from the `sysinfo` crate. A worker that could not start shows an `unavailable` row whose tooltip carries the supervisor's honest reason (usually "run scripts/build-worker.mjs" or "run scripts/setup-python.mjs").

## The table of workers

Every worker declares its task kinds in `hello`; `worker_task` routes a task to the worker that declared its kind (`route_kind`; the media worker's own kinds route there even before its hello). A kind no worker declared is `WORKER_UNAVAILABLE` at the client.

| Worker | Kinds | Where it comes from |
| --- | --- | --- |
| `media-worker` | `hashFile`, `probeMeta` | the Rust binary — `node scripts/build-worker.mjs` builds it and places `src-tauri/binaries/media-worker-<triple>.exe` where both `tauri dev` and `tauri build` (via `bundle.externalBin`) find it; `verify.sh` runs it |
| `python-worker` | `pyInfo`, `probeAudio`, `peaks`, `transcribe` | a Python interpreter running `src-tauri/python/worker/broll_worker.py` with `-u`, its working directory the script's folder |

Where the media-worker binary is looked for, in order: next to the app exe under the plain sidecar name, next to the exe under the triple name, (debug builds only) `src-tauri/binaries/<triple>` relative to a dev exe, then a plain `cargo build` output next to the exe. Release builds never look outside their own folder.

## The wire (`src/kernel/protocol/worker.ts` is the authority)

| Line | Direction | Meaning |
| --- | --- | --- |
| `hello { workerId, kinds, pid, version }` | worker → supervisor | the first line: I am alive and answer these kinds |
| `heartbeat { ts }` | worker → supervisor | every 500 ms |
| `task { taskId, kind, payload }` | supervisor → worker | do this |
| `started { taskId }` | worker → supervisor | optional: the task left the worker's queue and began — the app's run moves from Queued to Running here (the Python worker sends it; a worker that never does is started by its first `progress`) |
| `progress { taskId, pct?, note? }` | worker → supervisor | how far along a task is |
| `result { taskId, ok, value? \| error? }` | worker → supervisor | the answer, exactly once |
| `log { level, text }` | worker → supervisor | say this in the Terminal (a worker has no console in release) |
| `cancel { taskId }` | supervisor → worker | the caller gave up; the worker answers the task with a `CANCELLED` result |
| `shutdown` | supervisor → worker | finish up and exit |

What the webview receives on `worker://event` is the forwarded worker lines plus the supervisor's own verdicts: `spawned`, `unresponsive`, `responsive`, `crashed { code, stderrTail, willRestart, restarts }`, `dead`, `unavailable { workerId?, reason }`. The Rust sides mirror these with serde structs; `tests/workerRustShapes.test.ts` keeps them in step. The four Rust invokes: `worker_task`, `worker_cancel`, `worker_kill`, `get_worker_info`.

## The hash parity story (the reason to trust it)

The library's content id is `SHA-256(first 128 KB ‖ last 128 KB ‖ 8-byte big-endian size)` — with real teeth: a file at or under 128 KB has an EMPTY tail (never hash the head twice), files between 128 KB and 256 KB hash overlapping bytes twice, and the size is the CALLER's stat. The worker's `hash_file` reproduces the webview's `fingerprintPath` (`src/plugins/library/libraryFs.ts`) **byte for byte**: six digests are pinned as literals in BOTH the webview tests (`tests/workerHash.test.ts`, `tests/libraryFsFallback.test.ts`) and the worker crate's `#[test]`s — five bracketing the 128 KB boundary plus a LYING-SIZE case (fewer real bytes than the declared size: both languages truncate, never zero-pad, and encode the declared size). If either side ever drifts, a test goes red. A `hashFile` task without a size is refused (`BAD_PAYLOAD`) — defaulting to 0 would mint a well-formed digest no webview run could ever produce.

## The flag and the fallback (I1)

Settings → Plugins → the kernel's **"Fingerprint files with the worker process"** boolean (`kernel.workerHash`, default ON). A library scan then hashes through the worker — and the scan itself is a visible, cancellable run in Processes (kind `library.scan`, labelled `scan <root name>`, progress `N/M fingerprinted (worker)`). While the run rides the worker, the supervisor's heartbeat verdict is the run's verdict: the row shows **unresponsive** (the `RunRecord.unresponsive` FLAG — never a status) until beats resume. If the worker crashes mid-scan, each remaining file silently falls back to the in-page hash (identical digest), narrated once in the Terminal. Flag off, browser build, worker dead or missing: the in-page path does everything.

- `BCV_WORKER_DISABLE=1` (set before launch) skips the supervisor entirely; the Workers section says so.
- `probeMeta` exists in the protocol as a stated stub (`{ notImplemented: true }`) — the slot where deeper media probing plugs in later.

## The Python worker

**Python is discovered by Rust, never named by the webview** (C23: the webview cannot run programs). The interpreter must be a venv at `python/.venv` under one of the roots — next to the app exe, the app's resource dir, or (debug builds only) the repo's `src-tauri` — or the file `PYTHON_WORKER_EXE` points at. A bare `python` on PATH is never used: an unknown interpreter with unknown packages is not a worker. The worker script ships as a bundle resource (`python/worker/*` in `tauri.conf.json`); the venv is NOT bundled.

`node scripts/setup-python.mjs` makes the venv from `src-tauri/python/requirements.txt` (`onnx-asr[hub]`, faster-whisper, Demucs, torch, torchaudio, numpy); `--cuda` installs the CUDA 13 torch wheels (`--cuda=cu126` for an older driver; Parakeet then runs on the CPU) after uninstalling a CPU torch first (pip treats `+cpu` and `+cu130` as the same version) — the same CUDA generation as `onnxruntime-gpu`, because `cudnn64_9.dll` ships in both torch and the nvidia pip package and Windows loads that name once per process. It then installs exactly ONE ONNX Runtime — the engine Parakeet runs on — after uninstalling both candidates: `onnxruntime-gpu` plus the CUDA 13 libraries from pip (`nvidia-cuda-runtime nvidia-cublas nvidia-cudnn-cu13 nvidia-cufft nvidia-curand nvidia-cuda-nvrtc`) with `--cuda`, else `onnxruntime`; the two packages cannot share a venv. The script finishes by importing the packages and printing whether torch sees a GPU and which providers ONNX Runtime offers. Missing venv → the Processes row says so, and the model nodes refuse with the same sentence. The first transcription downloads the model it needs into the Hugging Face cache — NVIDIA Parakeet-TDT v3 (about 2.5 GB, the default), or a Whisper model (about 3 GB for `large-v3`, 1.6 GB for `large-v3-turbo`) for a language Parakeet does not know — and Demucs' `htdemucs` (about 80 MB); the loaded model stays cached between tasks.

How the script keeps the app honest and the machine usable:

- **Heavy imports happen inside a task** (torch, faster-whisper, `onnx-asr`, ONNX Runtime, Demucs), so the worker says hello in milliseconds and a missing package fails ONE task with an install hint instead of killing the worker.
- **Windows stdin is polled, never read blocking**: while any thread sits in a blocking read of the stdin pipe, loading a C-extension DLL in another thread waits for that read to return — numpy's first import would wait for a stdin line that never comes. So `_stdin_lines` asks `PeekNamedPipe` every 15 ms and reads only the bytes that are there. Any future Python worker keeps this reader.
- **Long stages tick a progress line every 2 s** (`_ticking`: a model download shows the bytes of the expected size, Demucs' first run its stage), so the run never looks stalled — the kernel marks a run **stalled** after two minutes without a signal (`STALE_AFTER_MS`).
- **The maths gets half the logical cores minus one** (`THREADS`, set as `OMP_NUM_THREADS` / `MKL_NUM_THREADS` / `OPENBLAS_NUM_THREADS` / `CT2_INTRA_THREADS`, CTranslate2's `cpu_threads` and `torch.set_num_threads`; `py.info` reports it), and the process lowers its own priority too (`BELOW_NORMAL_PRIORITY_CLASS` on Windows, `nice(5)` elsewhere) — the belt for a `PYTHON_WORKER_EXE` run. On the app side the card and the run take at most five progress patches a second. A model may still take long — it must never take the UI with it.
- **Output is UTF-8** whatever the console code page, and every line is written under a lock so the heartbeat thread and the task thread never interleave characters.
- **CUDA**: CTranslate2 loads cuBLAS / cuDNN itself; the worker adds torch's `lib` folder to the DLL search path before the model loads so those DLLs are found, and calls `onnxruntime.preload_dlls()` so ONNX Runtime finds its CUDA 13 libraries in the `nvidia-*` pip packages — nothing on the machine's PATH is needed. `py.info` reports both verdicts: `cuda` (torch) and `onnxCuda` (ONNX Runtime's `CUDAExecutionProvider`), plus `onnxAsr` (the package imports).
- **The speech model is chosen by language** (`_pick_model`): `auto` is Parakeet unless the card asks for a language outside Parakeet's 25 (`PARAKEET_LANGS`), then Whisper `large-v3` on CUDA / `large-v3-turbo` on a CPU; a named model is taken as is. Parakeet runs through `onnx-asr`: Silero VAD cuts the audio at silences into pieces of at most 25 s, each piece is recognized with token timestamps, and `_words_from_tokens` joins the tokens into words (a word ends where the next starts, at most 2 s later). Measured: 177 s of speech in 7.9 s on the GPU, 22.7 s on the CPU.

Audio comes straight out of the video file through PyAV (faster-whisper's own decoder) — no ffmpeg on the machine, ever. A generated clip is written once to `$APPDATA/python-models/<nodeId>.<ext>` so the worker has a path; an asset's file is read in place.

## Killing and watching

- Processes → Workers → **Kill** (or dispatch `worker.kill { workerId: "media-worker" }` / `"python-worker"`, or kill the PID from Task Manager): the supervisor narrates the crash with the stderr tail, restarts fresh, and any in-flight scan falls back mid-file. In the browser build `worker.kill` answers `NOT_AVAILABLE`.
- Freeze without death (a debugger, a hung syscall): after 1.5 s of silence the row turns **unresponsive** (a flag, not a kill) and clears when heartbeats resume. A scan riding the worker wears the same verdict on its run row.
- A brand-new spawn shows as **starting** until its `hello` line arrives with the version and task kinds — only then does the row say **running**. The boot seed never turns a hollow `spawned` row into a synthetic hello.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| Workers are spawned FROM RUST with `tokio::process` — zero capability entries | Capabilities gate only webview→Rust calls; the webview must stay unable to run programs (C23) | `tauri-plugin-shell` from the webview |
| The wire is NDJSON over stdio, and the zod schema in `src/kernel/protocol/worker.ts` is the authority | Language-agnostic: the Rust binary and the Python script speak the same lines; the Rust serde structs mirror the schema and a test keeps them in step | A binary protocol; gRPC |
| A worker exits itself when its stdin hits EOF | The pipe closes when the app dies, so there are no orphans and app exit needs nothing special | Tracking child pids at exit |
| Heartbeats every 500 ms; 3 missed = `unresponsive`, a FLAG that clears when beats resume | A frozen worker is reported, not killed — a debugger or a slow syscall is not a crash | Killing on the first missed beat |
| Crashes restart with backoff 0.5 s / 2 s / 8 s; three strikes = `dead` until the next launch; a manual Kill resets the strikes and revives in 200 ms | A crash loop must not spin forever; a user's Kill is a request for a fresh start, not a strike | Unlimited restarts; Kill as a permanent stop |
| The last 40 stderr lines ride the `crashed` event | The honest "why" lands in the Terminal with the crash line | Reading a log file after the fact |
| Supervisor traffic rides `worker://event` / `worker://metrics` (Tauri events); the one hub event is `worker.statusChanged` | The hub is for app events; 1 Hz metrics and result lines would spam every hub listener and the log bridge | Hub events per line |
| The client's transport is injected; `src/platform/workerBridge.ts` is the only worker file that touches Tauri | `src/kernel` imports no Tauri; tests drive the client with fakes | Tauri calls in the kernel |
| The supervisor runs a TABLE of workers, one supervise loop each, routed by the kinds each `hello` declared | One `worker_task` command for every worker; the client never guesses a worker for a kind it has not seen; a new worker is a row in the table | A `workerId` on every request; one worker per feature |
| The media worker's own kinds route to it before its hello | The library's first callers ask before the hello can land | Making them wait |
| An optional `started { taskId }` line moves a worker-riding run from Queued to Running; the first `progress` is the fallback | A task waiting behind a busy worker must read "Queued · N ahead", not "Running"; an old worker binary without the line still works | Starting the run when the task is submitted; making the line mandatory |
| `cancel { taskId }` is on the wire and a timed-out task is cancelled on the worker too | A transcription runs minutes; without cancel a timed-out task would keep the worker busy for a caller who gave up | Killing the worker process to stop a task |
| The unresponsive verdict is a stored `RunRecord` FLAG, never a status | A run's status is its lifecycle; a worker hiccup must not corrupt it | A new status |
| `hash_file` reproduces `fingerprintPath` byte for byte, pinned by six cross-language fixtures | A drifting digest would fork every library item's identity silently | Trusting a code review |
| A `hashFile` task without a size is refused | Defaulting to 0 mints a well-formed digest no webview run produces | A zero default |
| The webview hash path stays the fallback behind `kernel.workerHash` (I1) | The browser build, a missing binary and a mid-scan crash all keep working with identical digests | Requiring the worker |
| A library scan is a visible, cancellable run (`library.scan`) | Work the user waits on belongs in Processes | A silent scan |
| The Python interpreter is discovered by Rust from fixed roots or `PYTHON_WORKER_EXE`; never a PATH `python`, never a path the webview names | C23: a webview-set interpreter path would let the webview run programs; a PATH python with unknown packages is not a worker | A `python.interpreter` setting |
| The venv is NOT bundled; the script is a resource and `scripts/setup-python.mjs` makes the environment | Torch and the model weights are gigabytes and hardware-specific (CPU / CUDA wheels); a bundle cannot choose | PyInstaller one-file; bundling a CPU venv |
| The setup script installs exactly ONE ONNX Runtime (`onnxruntime-gpu` + the CUDA 13 `nvidia-*` pip libraries with `--cuda`, else `onnxruntime`), uninstalling both first | The two packages cannot coexist in one venv; the pip libraries let the GPU build run with no CUDA on the machine's PATH | Both builds side by side; a system CUDA install |
| Parakeet is the default speech model and `auto` falls back to Whisper only for a language Parakeet does not know | Parakeet is many times faster with word timestamps for 25 languages; the language is what the card knows, so the choice follows it, not the hardware | Whisper for everything; Parakeet only |
| The Python worker imports torch / faster-whisper / onnx-asr / Demucs INSIDE a task | The hello must arrive in milliseconds (the 1.5 s threshold); a missing package should fail one task, not the worker | Importing at start |
| The Python worker POLLS stdin on Windows (`PeekNamedPipe` every 15 ms) — never a blocking read | A blocking stdin read in any thread blocks C-extension DLL loads in every other thread on Windows; the first live run hung at numpy's import | Pre-importing every heavy module; reading on the task thread |
| Long stages tick a progress line every 2 s | The kernel marks a run stalled after two minutes of silence; a 1.6 GB download is silent otherwise | Raising the kernel's threshold |
| Every worker spawns BELOW NORMAL priority; the Python worker caps its maths at half the logical cores minus one and sets the class on itself too | A model saturating every core at the app's priority froze the UI and the laptop | Throttling inside the model loop; asking the user to close things |
| Audio decodes through PyAV inside the worker; no ffmpeg anywhere | No ffmpeg on the machine and none bundled; PyAV comes with faster-whisper | Bundling ffmpeg |
| A generated clip is written once to `$APPDATA/python-models/` for the worker; an asset's file is read in place | The worker needs a path; the store's bytes have none; writing once keeps re-runs cheap | Streaming bytes over stdin |
| The Workers table is seeded from `get_worker_info` at boot, and a hollow `spawned` row never becomes a synthetic hello | Events that fired before the window listened must not be lost; a client that goes available with zero kinds would route nothing | Trusting only live events |
| `worker.kill` is agent-visible; it is a restart button | An agent diagnosing a stuck worker may bounce it; the supervisor revives it with the strikes reset | A UI-only kill |
| `probeMeta` stays a stated stub | The protocol slot exists so deeper probing plugs in without a wire change | Removing the kind |

## Where things are enforced

`tests/workerHash.test.ts` and `tests/libraryFsFallback.test.ts` (the six pinned digests and the fallback), the media-worker crate's `#[test]`s and the supervisor's (`cargo test` — backoff, strikes, the stderr ring, the release-only search roots, kinds routing), `tests/workerClient.test.ts` (the per-worker state machine, `WORKER_GONE`, cancel, timeouts, `onStarted` exactly once), `tests/workerWiring.test.ts` (the narration and the hub summary agree with the store), `tests/workerRustShapes.test.ts` (the Rust serde shapes match the zod schema; the supervisor forwards `started`), `tests/kernelImports.test.ts` (no Tauri in the kernel client). Any Rust-touching change runs `cargo check && cargo clippy -- -D warnings && cargo test` by hand.
