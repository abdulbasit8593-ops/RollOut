---
name: bcv-handbook-workers
description: OS workers (Phase 11) — the media-worker process, the Rust supervisor (heartbeats, crash restarts, metrics), the NDJSON protocol, the byte-for-byte hash parity story, the kernel.workerHash flag and the webview fallback, worker.kill and the Processes Workers section.
---

# OS workers (Phase 11)

The app can now run **separate helper programs** ("workers" — never "sidecar", which in this codebase means the library's `.broll-library.json` metadata file). A worker is a real OS process: if it crashes, the app does not; if it hangs, the app says so. The first worker is `media-worker`, and its first real job is the library's file fingerprinting.

## The pieces

- **The worker binary** (`src-tauri/workers/media-worker/`, a Rust cargo-workspace member): prints one JSON object per line ("NDJSON") on stdout — `hello` when it starts, a `heartbeat` every 500 ms, `result` lines answering tasks, `log` lines for the Terminal — and reads `task`/`shutdown` lines from stdin. It exits by itself when the app dies (its stdin pipe closes), so there are no orphan processes.
- **The supervisor** (`src-tauri/src/supervisor.rs`, started from `.setup()`): spawns the worker FROM RUST — capabilities gate only webview→Rust calls, so this needed **zero** entries in the capability file. It watches the heartbeat (3 missed = **unresponsive**, a flag that clears when beats resume), keeps the last 40 stderr lines, and on exit reports **crashed** with the exit code and that stderr tail — then restarts with growing pauses (0.5 s, 2 s, 8 s). Three crashes = **dead** until the next launch. A manual Kill resets the counter: kill is a restart button, not a funeral. `CREATE_NO_WINDOW` keeps release builds from flashing a console per spawn.
- **The webview client** (`src/kernel/workers/client.ts`, transport injected like every kernel bridge): correlates tasks by id, rejects everything in flight with `WORKER_GONE` on a crash, and answers `available()` so callers can fall back. Supervisor traffic rides the Tauri events `worker://event` / `worker://metrics` — never the kernel hub; the one hub-visible summary is `worker.statusChanged`.
- **The Processes tab** gains a **Workers** section: the worker (its task kinds on a sub-line), pid, state, CPU, RSS (memory), restarts, uptime, and **Kill** (the `worker.kill` command, agent-visible). Metrics arrive at 1 Hz from the `sysinfo` crate. A worker that could not start shows an `unavailable` row whose tooltip carries the supervisor's honest reason (usually "run scripts/build-worker.mjs").

## The hash parity story (the reason to trust it)

The library's content id is `SHA-256(first 128 KB ‖ last 128 KB ‖ 8-byte big-endian size)` — with real teeth: a file at or under 128 KB has an EMPTY tail (never hash the head twice), files between 128 KB and 256 KB hash overlapping bytes twice, and the size is the CALLER's stat. The worker's `hash_file` reproduces this **byte for byte**: six digests are pinned as literals in BOTH the webview tests (`tests/workerHash.test.ts`, `tests/libraryFsFallback.test.ts`) and the worker crate's `#[test]`s — five bracketing the 128 KB boundary plus a LYING-SIZE case (fewer real bytes than the declared size: both languages truncate, never zero-pad, and encode the declared size). If either side ever drifts, a test goes red.

## The flag and the fallback (I1)

Settings → the **"Fingerprint files with the worker process"** boolean (`kernel.workerHash`, default ON). A library scan then hashes through the worker — and the scan itself is now a visible, cancellable run in Processes ("scan <root>", progress `N/M fingerprinted (worker)`). If the worker crashes mid-scan, each remaining file silently falls back to the in-page hash (identical digest), narrated once in the Terminal. Flag off, browser build, worker dead or missing: the in-page path does everything, exactly as before.

- `BCV_WORKER_DISABLE=1` (set before launch) skips the supervisor entirely.
- No binary found? Run `node scripts/build-worker.mjs` once — it builds the worker and places `src-tauri/binaries/media-worker-<triple>.exe` where both `tauri dev` and `tauri build` (via `bundle.externalBin`) find it. `verify.sh` runs it for you.
- `probeMeta` exists in the protocol as a stated stub (`{notImplemented: true}`) — the slot where ffmpeg-grade probing plugs in later. The protocol is language-agnostic: the Python worker (below) is the second speaker of the same NDJSON to the same supervisor.

## A table of workers, and the Python one (PY-1, 2026-09-13)

The supervisor runs **one supervise loop per worker** now; every worker declares its task kinds in `hello`, and `worker_task` routes a task to the worker that declared its kind (the media worker's own kinds route there even before its hello). Two workers today:

| worker | what | where it comes from |
| --- | --- | --- |
| `media-worker` | `hashFile`, `probeMeta` | the Rust binary (`scripts/build-worker.mjs`) |
| `python-worker` | `pyInfo`, `probeAudio`, `transcribe` | a Python interpreter running `src-tauri/python/worker/broll_worker.py` |

**Python is discovered by Rust, never named by the webview** (C23 stays: the webview cannot run programs). The interpreter must be a venv at `python/.venv` under one of the roots — next to the app exe, the app's resource dir, or (debug builds only) the repo's `src-tauri` — or the file `PYTHON_WORKER_EXE` points at. A bare `python` on PATH is never used: an unknown interpreter with unknown packages is not a worker. `node scripts/setup-python.mjs` makes the venv (`--cuda` for the CUDA torch wheels) from `src-tauri/python/requirements.txt`; the worker script ships as a bundle resource (`python/worker/*`). Missing venv → the Processes row says so, and the model nodes refuse with the same sentence.

**The wire grew `cancel {taskId}`** (supervisor → worker): the worker answers the task with a `CANCELLED` result. The client (`src/kernel/workers/client.ts`) is per-worker now — `available(workerId)`, `workerFor(kind)`, `request(kind, payload, { timeoutMs, onProgress, signal })` (a transcription runs minutes: the caller sets the timeout, sees the worker's progress, and an aborted signal cancels on the worker), `cancel(taskId)`. A crash rejects only that worker's tasks. `unavailable` carries `workerId`.

**The Python worker** (`broll_worker.py`) mirrors the Rust one: hello, a heartbeat thread, one task at a time on a worker thread (the heartbeat never stops while a model loads), `cancel` checked between transcription segments, exit on stdin EOF. Heavy imports happen inside a task, so a missing package fails one task with an install hint instead of killing the worker.

**The Windows stdin rule (2026-09-13).** The first live transcription stalled forever at 1 %: on Windows, while any thread is blocked in a read of stdin (ReadFile on the pipe), loading a C-extension DLL in another thread waits for that read to return — numpy's first import on the task thread waited for the next stdin line, which never came. The worker therefore never blocks on stdin: `_stdin_lines` polls `PeekNamedPipe` every 15 ms and reads only the bytes that are there. Any future Python worker keeps this reader. Long stages (a model download, Demucs' first run) tick a progress line every 2 s so the run is never flagged unresponsive (the kernel's 2-minute rule).

**The machine stays usable (2026-09-16).** The first live transcription froze the UI and the laptop: the worker ran at normal priority with a thread on every logical core. Now every worker is spawned BELOW NORMAL priority (`BELOW_NORMAL_PRIORITY_CLASS` in the supervisor's creation flags; Windows lets the venv launcher's child inherit it; the Python worker also sets it on itself and `nice(5)` elsewhere), and the maths gets HALF the logical cores minus one (`THREADS` — OMP / MKL / CTranslate2 `cpu_threads` / `torch.set_num_threads`; `py.info` reports it). The loaded Whisper model stays cached between tasks. On the app side the card and the run take at most five progress patches a second. A model may still take long — it must never take the UI with it.

**CUDA.** `node scripts/setup-python.mjs --cuda` installs the cu126 torch (`--cuda=cu130` for a newer index) after uninstalling a CPU torch (pip treats `+cpu` and `+cu126` as the same version). CTranslate2 loads cuBLAS / cuDNN itself; the worker adds torch's `lib` folder to the DLL search path before the model loads so those DLLs are found.

## Killing and watching

- Processes → Workers → **Kill** (or dispatch `worker.kill {workerId:"media-worker"}`, or kill the PID from Task Manager): the supervisor narrates the crash with the stderr tail, restarts fresh, and any in-flight scan falls back mid-file.
- Freeze without death (a debugger, a hung syscall): after 1.5 s of silence the row turns **unresponsive** (a flag, not a kill) and clears when heartbeats resume. A scan currently riding the worker wears the same verdict: its run row in Processes shows "unresponsive" (the `RunRecord.unresponsive` flag — never a status) until the beats come back.
- A brand-new spawn shows as **starting** until its `hello` line arrives with the version and task kinds — only then does the row say **running**.
