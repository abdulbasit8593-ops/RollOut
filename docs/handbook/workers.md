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
- `probeMeta` exists in the protocol as a stated stub (`{notImplemented: true}`) — the slot where ffmpeg-grade probing plugs in later. The protocol is language-agnostic: a Node or ffmpeg worker speaks the same NDJSON to the same supervisor.

## Killing and watching

- Processes → Workers → **Kill** (or dispatch `worker.kill {workerId:"media-worker"}`, or kill the PID from Task Manager): the supervisor narrates the crash with the stderr tail, restarts fresh, and any in-flight scan falls back mid-file.
- Freeze without death (a debugger, a hung syscall): after 1.5 s of silence the row turns **unresponsive** (a flag, not a kill) and clears when heartbeats resume. A scan currently riding the worker wears the same verdict: its run row in Processes shows "unresponsive" (the `RunRecord.unresponsive` flag — never a status) until the beats come back.
- A brand-new spawn shows as **starting** until its `hello` line arrives with the version and task kinds — only then does the row say **running**.
