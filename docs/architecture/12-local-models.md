# 12. Local models: the Python worker, transcription and audio cards

## Purpose

Some models should run on the user's own computer: no upload, no bill, no account. The first of them is *transcription* — turning the speech in a clip into words, each with the second it starts and the second it ends. Words with timestamps are the raw material of B-roll: a caption lane on the timeline, a subtitle file, and a way for a document or an AI agent to say "put this clip over the sentence about the river". The Transcribe card is the seed of that Documents / agent integration.

The goal is that a heavy model (Whisper, Demucs) runs on the laptop **without the app ever freezing**, that the words land on the canvas as ordinary cards the rest of the app already understands, and that the Python environment — gigabytes of wheels and weights that differ per machine — is set up honestly rather than pretended.

How we achieve it: a Python *worker* (a separate process speaking the app's NDJSON worker wire) is spawned and supervised by Rust like every other worker; the Rust side *discovers* the interpreter in a fixed venv, so the page never names a program to run. The `python-models` plugin (namespace `py`) contributes three node types — the **Audio card** (a video's sound, a reference to the video's own bytes), the **Transcribe card** (the model, with Run / progress / Cancel inside a kernel run) and the **Word-timeline card** (a video card that also carries `words[]`) — plus eleven `py.*` commands, so every gesture is a command an agent can dispatch. The worker says hello in milliseconds because it imports torch only inside a task, ticks progress every two seconds during a download, runs below normal priority on half the cores, and answers `cancel`. The Studio reads the words duck-typed (`data.words`) to draw its caption lane; it never names the plugin.

## Words you need

| Term | Meaning |
| --- | --- |
| worker | a separate OS process the app talks to over stdin / stdout; if it crashes the app does not |
| supervisor | the Rust code (`supervisor.rs`) that spawns every worker, watches its heartbeat, restarts it and forwards its lines to the page |
| NDJSON | "newline-delimited JSON" — one JSON object per line; the worker wire |
| kind | the name of a task a worker answers (`transcribe`, `pyInfo`); a worker lists its kinds in its `hello` line |
| hello | the first line a worker prints: its id, its kinds, its pid, its version |
| heartbeat | a line every 500 ms that says "still alive"; three missed beats flag the worker *unresponsive* |
| venv | a Python "virtual environment": a private folder with its own interpreter and packages, here `src-tauri/python/.venv` |
| Whisper | OpenAI's speech-to-text model; the app runs it through `faster-whisper` (a CTranslate2 build) with word timestamps |
| Demucs | a model that separates a song into stems (vocals, drums, …); the app uses the `htdemucs` vocal stem so lyrics transcribe without the instruments |
| PyAV | Python bindings for FFmpeg's libraries, shipped inside `faster-whisper`; it decodes a video file's audio in-process, so no ffmpeg program is needed on the machine |
| CUDA | NVIDIA's GPU compute platform; a CUDA torch makes Whisper about ten times faster |
| int8 / float16 | the number formats the model computes in — int8 on a CPU (small and exact enough), float16 on a GPU |
| word timestamp | a `{ text, start, end, prob }` record: one spoken word and the seconds it spans |
| SRT | SubRip subtitle text: numbered blocks of `hh:mm:ss,mmm --> hh:mm:ss,mmm` and a line of text |
| mirror | copying a card's *media fields* (`blobKey`, `path`, `posterKey`, size, length, colour) so a new card points at the same bytes — a reference, never a second copy |
| handle | a small record that says where bytes live (`{ src: "blob", key }` or `{ src: "file", path }`), never the bytes themselves |
| data type | the label on a port that decides which cards may connect (`video`, `audio`, `sound`, `transcript`) |
| executor | the function a node type registers so `gen.run` knows how to run that card inside a kernel run |
| run | the kernel's record of one piece of work: status, progress, cancel — the Processes tab lists them |
| background patch | a store write with no undo snapshot (a card's progress %, its status); a user action is one snapshot |
| pool | the list of ready media cards on the open canvas that the Studio's Media pane and the timelines read (`ctx.media.pool()`) |
| captions lane | the strip of lit words the timeline under the canvas draws above the tracks when the card has a transcript |

## How it works

### The three cards and their ports

```text
  video card ──ref──▶ [ Audio card ] ──ref──▶ [ Transcribe card ] ──result──▶ [ Word-timeline card ] ──▶ (video out)
  (any ready video)    py.audio               py.transcribe                  py.transcript
                       in: video              in: sound (= audio | video)    in: transcript (system)
                       out: audio             out: transcript (system)       out: video
```

- **`py.audio` — the Audio card.** Its data is the source video's media fields mirrored (`audioCardData` in `commands.ts` calls `mirrorMedia`) plus `name`, `sourceNodeId`, `kind: "audio"`, `status: "ready"` and `durationSec`. Nothing is extracted on the page: the card points at the video's own bytes. Because it says `kind: "audio"` and is `ready`, one duck-typed predicate — `isReadyAudio` in [pool.ts](../../src/kernel/media/pool.ts) — lets it ride the Studio pool (`meta.kind: "audio"`), land on a sequence's audio track, file into the Library and play in the Inspector. `PyAudioNode.tsx` draws a large mirrored waveform on a dark stage (`getPeaks` → `drawWave`, both shared with the Inspector's `AudioView`), the length / speed / mute chips, and where it came from. While the card is selected with the Inspector open, the played part lights: the card reads `usePlayhead` rounded to a tenth of a second, so it redraws at most ten times a second. The Inspector's **Adjust › Audio** section (`AudioSection.tsx`, registered with `appliesTo: { dataTypes: ["audio"] }`) shows In / Out (read-only — the timeline under the canvas writes the trim when the clip's edges move), Speed (`speed.set`), Volume and Mute (`py.setAudioProps`). Every slider keeps its live value in `useLiveEdit` while dragged and commits one command on release.
- **`py.transcribe` — the Transcribe card.** Category `generators`, so the dock offers it (`ui.dock`: the Microphone button dispatches `py.addNode`). Its input port is the union `sound` (`accepts: ["audio", "video"]`) so a video connects directly. Data: `model`, `language`, `separateVocals` (each a `<select>` that dispatches `py.setParams`), and the run view `status` / `progressPct` / `progressNote` / `error`. `PyTranscribeNode.tsx` is a fixed-height layout that never reflows between states: a head with the status pill (and a Cancel ✕ that dispatches `run.cancel` while running), three fields (disabled while running), a status box of constant height (progress bar + note, or the failure, or the done summary, or a hint), and Run (`gen.run { genId }`).
- **`py.transcript` — the Word-timeline card.** Category `results`; it arrives only through a result edge. Its data is the source video mirrored (`MIRRORED_FIELDS` in `transcript.ts`: `path`, `blobKey`, `ephemeral`, `posterKey`, `width`, `height`, `durationSec`, `mediaDurationSec`, `avgColor`) plus `name` (the video's display name followed by " · words"), `status: "ready"`, `sourceNodeId`, `transcriberId`, `language`, `languageProb`, `model`, `device`, `vocalsSeparated`, `words[]`, `segments[]`, `transcribedAt`. Its output port is `video`, so it is a video everywhere: it plays on hover (`useVideoSlot("canvas.hover")` — the one hover decoder), goes fullscreen, joins the pool, feeds another transcriber. `PyTranscriptNode.tsx` shows the poster (`PosterImg`), the language and word-count chips, a "vocals" chip when Demucs ran, Copy SRT and Fullscreen buttons, and under the picture the **word strip** (`WordTimeline.tsx`): every word a block on a time axis, the spoken one lit. The lit word follows the hover preview's `currentTime`, sampled at about 15 Hz (every 66 ms) from a `requestAnimationFrame` loop; when nothing plays the strip rests at zero. Below the LOD threshold the card is a flat rectangle of its average colour like every media card.

### The data types

The plugin registers two data types through `ctx.dataTypes.register` (`PY_DATA_TYPES` in `nodeTypes.ts`): `sound` (a union of `audio` and `video` — what a transcriber takes) and `transcript` (the words). The `audio` data type itself is a core type in [dataTypes.ts](../../src/canvas/dataTypes.ts), next to `image` / `video` / `media`, because an audio *asset* from the Library needs it whether or not this plugin is enabled; the core `asset` union resolves to `audio` from `data.kind`. `mediaTypeOf` in [inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) answers `"audio"` for a sound card, and `dataTypes: ["media"]` still means image | video only — so the colour grade never applies to sound and sound gets its own sections and its own preview (`AudioView`).

The rest of the sound-as-media rules — how the pool lists sound, how the Library scans audio files, how `MediaView` hands sound to `AudioView`, how a sequence puts an audio card on its audio track — belong to [chapter 9](09-the-media-pipeline.md) (the media plane); this chapter states only what the Audio card must satisfy to count as sound: `kind: "audio"`, `status: "ready"` and a handle.

### The automatic Audio card

`activate` listens to `canvas.edgeCreated`. When the new edge is a `ref` edge, its target is a `py.transcribe` card, its source is not already an Audio card, and `mediaTypeOf(source) === "video"`, the plugin dispatches `py.insertAudioNode { edgeId }`. That command deletes the video → transcriber edge and adds an Audio card midway between the two (`x` = the middle of the gap minus half the card's width, the video's `y`) joined by two `ref` edges: video → audio → transcriber. One snapshot, so Ctrl+Z removes the card and restores the direct edge. A video wired into an Audio card by hand, or an edge that already goes through an Audio card, is left alone (`REJECTED`). The `sound` union is what lets the drag land in the first place; the rewrite is what gives the user the card.

### Life of a transcription

```text
 user            plugin (page)                     kernel            Rust                     Python worker
 ────            ─────────────                     ──────            ────                     ─────────────
 Run ──▶ gen.run {genId} ──▶ transcribeExecutor ──▶ run started
                 sourceVideoOf(id)   (Audio card → its video, or a video wired directly)
                 pythonUnavailableReason()  (null when python-worker is available)
                 filePathFor(video)  (an asset: its path; generated bytes: written ONCE to $APPDATA/python-models/<id>.mp4)
                 client.request("transcribe", {path, model, language, separateVocals},
                                {timeoutMs: 4 h, signal, onProgress}) ──▶ invoke worker_task ──▶ route_kind ──▶ stdin: {"type":"task",...}
                                                                                                   ◀── stdout: progress lines
                 onProgress → coalesced to ≤ 5/s → run.progress + a background patch on the card
                                                                                                   ◀── stdout: {"type":"result","ok":true,value}
                 placeTranscript(...) : ONE snapshot — the Word-timeline card + a result edge
                 patch the card: status done, "N words · lang"; toast; run.done()
```

Step by step (`executor.ts`):

1. `gen.run` finds the executor registered for `py.transcribe` (`ctx.nodeTypes.register(manifest, components, transcribeExecutor)`), or `py.transcribe { nodeId }` starts the same work under its own run. Either way a kernel run exists, so the Processes tab lists it and its Cancel works.
2. `sourceVideoOf` walks the edge on `in`: an Audio card leads to the video named by its `sourceNodeId`; a video connected directly is used as is. No source → `NOT_READY`.
3. Off the desktop, or when `python-worker` is not `available`, `pythonUnavailableReason()` returns the same sentence the Processes → Workers row shows (the supervisor's `reason`), the card turns `failed` with that sentence, and the command refuses with `NOT_AVAILABLE`. The docs promise the card says why.
4. The model's settings resolve as: the card's value, unless it is `auto`, then the plugin setting (`model`, `separateVocals` — declared in the manifest, under the plugin's id), and an `auto` that survives goes to the worker, which decides by hardware.
5. `filePathFor` gives the worker a path: an asset's own file is read in place; a generated clip's bytes are read from the blob store and written **once** to `<appData>/python-models/<nodeId>.<ext>` (skipped when the file exists — a re-run is free); an `ephemeral` browser file refuses `NOT_READY` ("save it first").
6. `client.request("transcribe", …)` with a four-hour timeout, an `AbortController` wired to `run.onCancel`, and `onProgress`. Progress lines can arrive many times a second on a GPU, so they are coalesced: the run and the card take at most one patch per 200 ms and the last one always lands.
7. The result must contain `words[]` (`BAD_RESPONSE` otherwise). `placeTranscript` builds the Word-timeline card 60 px right of the transcriber (width 320, height from the video's aspect capped at 1.2, plus 64 px for the strip), takes one snapshot and adds the card with a `resultEdge` (`kind: "result"`, not deletable). The transcriber's card records `lastResultNodeId` / `lastRunAt` and the run finishes.
8. A failure patches the card `failed` with the message; a `CANCELLED` code patches it back to `idle` with the note "cancelled".

### Cancel, end to end

Cancel ✕ on the card → `run.cancel { nodeId }` → the run's `onCancel` → `ac.abort()` → the client's `cancel(taskId)` → `invoke("worker_cancel")` → the supervisor looks the task up in its `tasks` map (taskId → the worker holding it) and writes `{"type":"cancel","taskId"}` to that worker's stdin → the worker sets the task's `cancelled` flag → `task.check()` raises `Cancelled` between transcription segments (and after the model load, after separation, after decoding) → a `result` with `ok: false, code: "CANCELLED"` → the client already rejected the promise with `CANCELLED` → the card reads `idle`. A task that timed out is cancelled on the worker too, so a caller who gave up never leaves the worker busy.

### The Python worker script

[broll_worker.py](../../src-tauri/python/worker/broll_worker.py) is one file that speaks the same wire as the Rust media worker ([worker.ts](../../src/kernel/protocol/worker.ts) is the authority for both):

```text
 worker → supervisor:  hello · heartbeat (every 500 ms, its own thread) · progress · result (exactly once per task) · log
 supervisor → worker:  task {taskId, kind, payload} · cancel {taskId} · shutdown
```

- **Kinds:** `pyInfo` (what this environment can do: Python version, whether `faster_whisper` and `demucs` import, CUDA and the GPU name, the Whisper models already in the HuggingFace cache, the thread cap), `probeAudio` (`{ path }` → duration / 16 kHz / mono), `transcribe`.
- **Hello in milliseconds.** The heavy imports (`torch`, `faster_whisper`, `demucs`) happen *inside* a task. A missing package fails one task with an honest message ("run scripts/setup-python.mjs"), never the worker.
- **Threads.** The heartbeat has its own thread; tasks run one at a time on a runner thread fed by a queue, so the heartbeat never stops while a model loads; the main thread only reads stdin. A second Run while one transcribes waits in the worker's queue.
- **Stdin is polled on Windows.** `_stdin_lines` calls `PeekNamedPipe` every 15 ms and `ReadFile`s only the bytes that are there. It must never be a blocking read: on Windows, while any thread sits in a blocking read of the pipe, loading a C-extension DLL in another thread blocks until that read returns — numpy's first import would wait for the next stdin line, which never comes.
- **The wire is UTF-8.** Both `stdout` and `stderr` are reconfigured to UTF-8 (`errors="backslashreplace"`), and the supervisor also sets `PYTHONIOENCODING=utf-8` and `PYTHONUNBUFFERED=1`; under a pipe Python would otherwise pick the locale code page and a note with a middle dot would become undecodable bytes.
- **The machine stays usable.** Before any heavy import the script sets `OMP_NUM_THREADS` / `MKL_NUM_THREADS` / `OPENBLAS_NUM_THREADS` / `CT2_INTRA_THREADS` to `THREADS = max(1, logical cores // 2 − 1)` and lowers its own priority (`BELOW_NORMAL_PRIORITY_CLASS` on Windows, `nice(5)` elsewhere). `torch.set_num_threads(THREADS)` and `cpu_threads=THREADS` repeat it for Demucs and Whisper.
- **Progress that never goes silent.** `_ticking(task, pct, note)` emits a progress line every 2 s while a long stage runs. During a model load the note counts the bytes already in the HuggingFace cache against the model's expected size ("downloading large-v3-turbo — 412 MB of 1.62 GB (first run only) · 37s"), so a gigabyte download is visible and the kernel's stale-run rule (`STALE_AFTER_MS`, two minutes without a signal) never fires on it.
- **`transcribe` in order:** resolve `device` (`auto` → `cuda` when torch sees a GPU, else `cpu`) and `computeType` (`float16` on CUDA, `int8` on CPU); pick the model (`auto` → `large-v3` on CUDA, `large-v3-turbo` on a CPU); `_arm_cuda_dlls` adds torch's `lib` folder to the DLL search path so CTranslate2 finds cuBLAS / cuDNN on Windows; load the model (a loaded model stays in `_MODEL_CACHE` between tasks — a different model / device / compute drops it); if `separateVocals` is `auto` or `on`, run Demucs `htdemucs` through `demucs.api.Separator`, take the `vocals` stem, average to mono, resample to 16 kHz (`auto` quietly transcribes the mix when Demucs is not installed; `on` fails with the install hint); otherwise decode the file's audio with PyAV (`faster_whisper.audio.decode_audio`, 16 kHz mono); then `model.transcribe(audio, language, word_timestamps=True, vad_filter=False, beam_size=5, condition_on_previous_text=True)`; every segment appends its words and reports progress as 35 + 60 × (segment end ÷ duration) with the running word count.
- **Result:** `{ language, languageProb, durationSec, model, device, computeType, vocalsSeparated, words: [{text, start, end, prob}], segments: [{start, end, text}] }`. Errors are `UNKNOWN_KIND`, `CANCELLED`, `NOT_FOUND` (no such file) or `PY_ERROR` with the last 4000 characters of the traceback as `detail`.
- **Exit:** on `shutdown`, or when stdin hits EOF because the app died — no orphan processes.

### How Rust finds the interpreter

`python_worker_spec` in [supervisor.rs](../../src-tauri/src/supervisor.rs) builds a `WorkerSpec { id, exe, args, cwd, unavailable }` for `python-worker`:

```text
 roots, in order:   <exe dir>            (a bundled install)
                    <resource dir>       (bundle.resources ships python/worker/*)
                    <exe dir>/../..      (DEBUG builds only — the repo's src-tauri under target/debug)
 script:            <root>/python/worker/broll_worker.py         (the first root that has it)
 interpreter:       <root>/python/.venv/Scripts/python.exe        (Windows; python/.venv/bin/python elsewhere)
                    else the file PYTHON_WORKER_EXE points at
                    else: unavailable — "no Python environment for the model nodes — run scripts/setup-python.mjs once …"
 spawn:             <python> -u <script>, cwd = the script's folder,
                    env PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8,
                    Windows creation flags CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS
```

A bare `python` on PATH is never a candidate: an unknown interpreter with unknown packages is not a worker. The page never names the interpreter, the script or an argument — the webview must stay unable to run programs. Release builds never look outside their install folder (the repo root is a debug-only root; `python_roots_stay_inside_the_install_in_release` pins it). A missing script or venv does not fail the app: the worker's row is `unavailable` with the honest sentence, the same sentence the Transcribe card and `py.info` refuse with.

The supervisor runs one supervise loop per `WorkerSpec` (the media worker and the Python worker), routes every `worker_task` by the kinds each worker declared in its `hello` (`route_kind`), remembers which worker holds which task for `worker_cancel`, watches the heartbeat (three missed = `unresponsive`, a flag that clears when beats resume), keeps a 40-line stderr tail, restarts a crashed worker with a 0.5 s / 2 s / 8 s backoff and gives up after three strikes (`dead`); the Processes Kill button resets the strikes. Everything the page learns arrives as the Tauri events `worker://event` and `worker://metrics` (1 Hz CPU / RSS / uptime), never the kernel hub; the one hub summary is `worker.statusChanged`.

### The per-worker client

[client.ts](../../src/kernel/workers/client.ts) is a pure task client whose transport is injected ([workerBridge.ts](../../src/platform/workerBridge.ts) is the only file that touches `@tauri-apps` for workers; it validates every event against the zod schema and drops an off-protocol payload with a console warning). The client keeps a state per worker (`starting` / `available` / `unavailable` / `dead`), fed by supervisor events, and a `kind → workerId` map from the hellos:

- `available(workerId)` — is that worker ready (the Transcribe card asks for `python-worker`; unnamed, the media worker for the library's hashing).
- `workerFor(kind)` — which worker declared a kind, from the hellos seen so far.
- `request(kind, payload, { timeoutMs, onProgress, signal })` — rejects `WORKER_UNAVAILABLE` (no worker declared the kind, or that worker is not `available`), `WORKER_BUSY` (over 64 tasks in flight), `CANCELLED` (the signal aborted), `TIMEOUT` (the default is 30 s; a transcription passes four hours), `WORKER_GONE` (that worker crashed mid-task — only *that* worker's tasks reject), or the worker's own error code. A timed-out task is cancelled on the worker too.
- `cancel(taskId)` — the `worker_cancel` invoke; true when the supervisor knew the task.

[wiring.ts](../../src/worker/wiring.ts) creates the client at boot (desktop only — in a browser `getWorkerClient()` is null and every caller falls back or refuses honestly), narrates every lifecycle event to the Terminal under the `worker` tag, feeds the Processes Workers table ([workersStore.ts](../../src/worker/workersStore.ts)) and seeds it from `get_worker_info` so a hello that fired before the page listened is not lost.

### Setting up the environment

[setup-python.mjs](../../scripts/setup-python.mjs) is the one way to make the venv:

1. Finds a Python 3.9+ (`py -3` then `python` on Windows; `python3` then `python` elsewhere) **only to create the venv** — the app itself never uses it.
2. Creates `src-tauri/python/.venv`, upgrades pip.
3. With `--cuda` (default `cu126`; `--cuda=cu130` for a newer index): uninstalls any `torch` / `torchaudio` first, then installs them from `download.pytorch.org/whl/<cuda>`. The uninstall matters: pip treats `2.x+cpu` and `2.x+cu126` as the same version and would keep the CPU one.
4. Installs [requirements.txt](../../src-tauri/python/requirements.txt): `faster-whisper>=1.1.0` (PyAV comes with it), `demucs>=4.0.1`, `torch>=2.2`, `torchaudio>=2.2`, `numpy>=1.26`.
5. Runs a one-line check (faster-whisper's version, whether Demucs imports, torch's version and `cuda available`) and prints the next step: restart the app; Processes → Workers lists `python-worker`.

The venv is **not** bundled with the app. Torch plus the Whisper weights are gigabytes, and the right wheels depend on the machine (CPU or which CUDA); a bundle cannot choose. What ships is the script (`bundle.resources: ["python/worker/*"]` in [tauri.conf.json](../../src-tauri/tauri.conf.json)). The first run of a model downloads it into the HuggingFace cache (large-v3 ≈ 3 GB, large-v3-turbo ≈ 1.6 GB; htdemucs ≈ 80 MB), and the card shows the download's progress.

### Where the words go next

- **The Inspector toolbar** ([InspectorPanel.tsx](../../src/inspector/InspectorPanel.tsx)) offers a Transcribe button for any video card and Copy SRT / Save .srt for any card whose `data.words` is an array — by `hasCommand("py.transcribeVideos")` / `hasCommand("py.transcriptSrt")` and `commandTitle(...)`, never by naming the plugin. The same rule gives the canvas right-click menu ([FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) `audioItems`) **Extract audio** and **Extract audio & transcribe** for a video or a batch of videos (`py.extractAudio` / `py.transcribeVideos { nodeIds }` — one snapshot for the whole chain, then one run per transcriber; the worker queues them).
- **The timeline under the canvas** draws a **captions lane**. `wordsFor(card, nodes)` in [canvasSequences.ts](../../src/plugins/studio/canvasSequences.ts) returns the card's own `data.words`, or the words of the newest card whose `sourceNodeId` is this card (by `transcribedAt`) — duck-typed on the shape `{ text, start, end }`, no plugin literal. `CanvasTimelinePanel.tsx` selects them and hands `captions` to `TimelineEditor.tsx`, which reserves `CAPTIONS_H` above the tracks and lights the current caption from a `useTimeline.subscribe` callback (a binary search over `captions` — never a React render per frame). `wordAt(words, t)` is the same binary search with a 50 ms grace after a word.
- **SRT.** `toSrt` prefers the worker's `segments` (Whisper's own sentence breaks); with no segments `linesFromWords` groups words into lines that break on a pause over 0.8 s, 42 characters, or 5 s of speech. `py.transcriptSrt` returns the text for an agent or the clipboard; `py.exportSrt` (UI-only) opens a save dialog and writes the file.
- **Agents** read `py.getTranscript { nodeId }` → `{ language, durationSec, words, segments }`, set `py.setParams`, start `py.transcribe`, and ask `py.info` what the environment can do.

### The commands (all `py.*`)

| Command | Does | Undo | Agent |
| --- | --- | --- | --- |
| `py.addNode { type, pos? }` | a Transcribe or Audio card at a position (the dock button; a drag drops it where released) | internal | yes |
| `py.setParams { nodeId, patch }` | a Transcribe card's `model` / `language` / `separateVocals` (zod enums — an unknown model is refused) | none | yes |
| `py.insertAudioNode { edgeId }` | video → transcriber becomes video → Audio → transcriber | internal | yes |
| `py.setAudioProps { nodeId, volume?, muted? }` | an Audio card's (or audio asset's) volume 0…2 and mute; a value of 1 / false is stored as absent | internal | yes |
| `py.extractAudio { nodeIds }` | an Audio card right of every ready video among the ids | internal | yes |
| `py.transcribeVideos { nodeIds, run? }` | Audio + Transcribe cards per video, and (default) the runs start at once | internal | yes |
| `py.transcribe { nodeId }` | run a Transcribe card under a kernel run (= `gen.run`) | internal | yes |
| `py.getTranscript { nodeId }` | the words, segments, language of a Word-timeline card | none | yes |
| `py.transcriptSrt { nodeId }` | the same as SubRip text | none | yes |
| `py.exportSrt { nodeId }` | save the .srt through a dialog | none | no (UI-only) |
| `py.info {}` | the worker's `pyInfo` (desktop only; `NOT_AVAILABLE` with the reason otherwise) | none | yes |

### Adding another local model

A new model is a new *kind* in the worker plus a card in this plugin — the same shape as transcription:

1. Add `kind_<name>(task)` to `HANDLERS` in `broll_worker.py` and the kind to `KINDS` (the hello declares it; routing needs nothing else). Import its packages inside the handler, call `task.check()` at every cancellable point, wrap long stages in `_ticking`, and add its packages to `requirements.txt`.
2. Add the kind to `PYTHON_WORKER_KINDS` in `worker.ts` (the protocol lists what each worker answers).
3. In the plugin: a node manifest in `nodeTypes.ts` (ports typed with real data types), a card component, an executor that resolves its source, gets a file path with `filePathFor`-style logic, calls `client.request(kind, …)` with a timeout / signal / coalesced progress, and places the result as a card with one snapshot; `py.*` commands for every control; a row in the plugin's `docs/index.md`; a test through the real host in `tests/pythonModels.test.ts`.

## Decisions

### The worker platform

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Python interpreter is discovered by Rust from fixed roots (`python/.venv` next to the exe, in the resource dir, or the repo in debug builds) or `PYTHON_WORKER_EXE`; never a PATH `python`, never a path the page names | C23: the webview must stay unable to run programs — a page-set interpreter path would be exactly that; a PATH python with unknown packages is not a worker | a `python.interpreter` setting; `tauri-plugin-shell` |
| Release builds never look outside their install folder for a venv or a script | a path like `<exe>/../..` escapes the install directory in a bundled app, often to a user-writable place | one root list for dev and release |
| The worker script ships as a bundle resource (`python/worker/*`); the venv does not | the script is a few KB; torch + weights are gigabytes and hardware-specific (CPU / CUDA wheels) — a bundle cannot choose | PyInstaller one-file; bundling a CPU venv |
| `scripts/setup-python.mjs` is the one way to make the venv, and it uninstalls torch before a `--cuda` install | pip treats `+cpu` and `+cu126` as the same version and keeps the one it has | a README of pip commands |
| The supervisor runs a TABLE of `WorkerSpec`s, one supervise loop each, and routes tasks by the kinds each hello declared | one `worker_task` command for every worker; the client never guesses a worker for a kind it has not seen; a third worker is one more spec | a `workerId` on every request; a second supervisor |
| The media worker's own kinds route to it before its hello | the library's first hash must not wait on the hello race | making every caller wait for hellos |
| The wire has `cancel { taskId }`; a timed-out task is cancelled on the worker too | a transcription runs minutes; without cancel a task whose caller gave up would keep the worker busy | killing the worker process to stop a task |
| Every worker spawns BELOW NORMAL priority (`CREATE_NO_WINDOW` plus `BELOW_NORMAL_PRIORITY_CLASS` in the creation flags) and the Python worker sets the class on itself too | a model saturating every core at the app's priority freezes the UI and the laptop; the venv launcher's real interpreter inherits the class on Windows, and the self-set covers `PYTHON_WORKER_EXE` and other platforms | throttling inside the model loop; asking the user to close things |
| The maths gets HALF the logical cores minus one (`THREADS`), set in the environment before any import | OMP / MKL / CTranslate2 / torch all read it; the app keeps the other half | letting the libraries default to every core |
| Supervisor traffic rides the Tauri events `worker://event` / `worker://metrics`, never the kernel hub | the hub's `namespace.noun` rule refuses `://` on purpose — worker chatter must not mix with app events; the one summary is `worker.statusChanged` | forwarding every worker line as a hub event |
| The zod schemas in `worker.ts` are the wire's authority; the Tauri transport drops an off-protocol payload with a warning | a Rust-side shape drift must never reach the client as data | trusting the Rust structs |
| The client's transport is injected; `src/kernel` imports neither `@tauri-apps` nor `src/platform` | the kernel runs in Node tests and in a browser; the fakes drive the client | a Tauri import in the client |
| A crash rejects only THAT worker's in-flight tasks with `WORKER_GONE`; a task whose worker is unknown dies with any worker | the media worker's hashing must survive a Python crash and vice versa | rejecting everything on any crash |
| A worker exits itself on stdin EOF; the app does nothing special at exit | the pipe closes when the app dies, so there are no orphans | a shutdown handshake at app exit |
| A brand-new spawn shows `starting` until the hello; the boot seed never synthesises a hello from a hollow row | a synthetic hello with zero kinds would mark the worker available and route nothing | seeding `running` from the spawn |

### Inside the worker script

| Decision | Why | What we rejected |
| --- | --- | --- |
| torch / faster-whisper / Demucs import INSIDE a task | the hello must arrive in milliseconds (three missed 500 ms beats flag the worker); a missing package fails one task with an install hint, not the worker | importing at start |
| Stdin is POLLED on Windows (`PeekNamedPipe` + `ReadFile` of the available bytes, every 15 ms) — never a blocking read | a blocking stdin read in any thread blocks C-extension DLL loads in every other thread on Windows; the first import of numpy on the task thread would wait for a line that never comes | pre-importing every heavy module at start (fragile: CTranslate2 / CUDA DLLs load later); reading stdin on the task thread |
| One task at a time on a runner thread; the heartbeat on its own thread; the main thread only reads | the heartbeat never stops while a model loads; a queue keeps a second Run honest instead of two models fighting for the cores | a thread per task; running tasks on the reader thread |
| Long stages tick a progress line every 2 s; a model load reports the bytes already in the HuggingFace cache against the expected size | the kernel derives "stalled" after two minutes of silence and a 1.6 GB download is silent otherwise; the user must see that nothing is stuck | raising the kernel's threshold; a spinner |
| `auto` picks `large-v3` on CUDA and `large-v3-turbo` on a CPU; `int8` on a CPU, `float16` on CUDA | large-v3 is the best but slow on a CPU; turbo is the practical CPU choice; the number formats match what each device computes fast | one model for every machine |
| The loaded Whisper model is cached between tasks and dropped when the request differs | a reload costs seconds and gigabytes of reads; a batch of videos reuses it | reloading per task; caching several models |
| `vad_filter=False`, `beam_size=5`, `condition_on_previous_text=True`, `word_timestamps=True` | silence detection would cut sung lines; the words are the product | the library defaults |
| Demucs separates the vocals BEFORE Whisper when `separateVocals` is `auto` (and Demucs imports) or `on`; the mono vocal stem is resampled to 16 kHz | lyrics transcribe far better without the instruments; `auto` degrades quietly to the mix when Demucs is absent, `on` fails with the hint | always separating (slow for speech); never separating |
| The video's audio is decoded in-process by PyAV (`decode_audio`, 16 kHz mono) | no ffmpeg program on the machine is needed; a video container is fine | requiring ffmpeg on PATH; a WAV written by the page |
| `_arm_cuda_dlls` puts torch's `lib` folder on the DLL search path before the model loads | CTranslate2 loads cuBLAS / cuDNN itself, and on Windows those DLLs ship inside the CUDA torch wheel | a separate CUDA install |
| stdout / stderr reconfigured to UTF-8 and `PYTHONIOENCODING=utf-8` set by the supervisor | under a pipe on Windows Python picks the locale code page and a middle dot in a note became undecodable bytes | ASCII-only notes |
| Errors are `UNKNOWN_KIND` / `CANCELLED` / `NOT_FOUND` / `PY_ERROR` with the traceback tail as `detail` | the card shows one sentence; the Terminal detail holds the honest why | a bare `False` |

### The plugin and its cards

| Decision | Why | What we rejected |
| --- | --- | --- |
| The transcriber's input is the UNION `sound` = audio \| video, and the plugin REPLACES a video edge with video → Audio card → transcriber on `canvas.edgeCreated` | attaching a video must create the audio node automatically: the union lets the drag land, the rewrite gives the card; one undo step | refusing videos; a hidden audio node |
| The Audio card MIRRORS its video's bytes (`mirrorMedia`) with `kind: "audio"`, `status: "ready"`; nothing is extracted on the page | no second copy of the media (I16); one duck-typed predicate (`isReadyAudio`) lets the pool, the Library and the sequences take it without naming the plugin; the waveform is the app's own peaks | a real audio extraction through the worker (bytes copied); a WAV written by the webview; a WebAudio decode of the whole video |
| The `audio` data type is a core type; the plugin registers only `sound` and `transcript` | an audio asset from the Library needs `audio` whether or not this plugin is enabled; the `asset` union resolves to it from `data.kind` | registering `audio` from the plugin |
| `mediaTypeOf` answers `audio`; `dataTypes: ["media"]` still means image \| video | the colour grade must never apply to sound; sound gets its own section (Audio) and its own preview (`AudioView`) | a separate "sound" registry |
| The Word-timeline card IS a video card (mirrored media fields + `words[]`), category `results`, out port `video` | the Inspector, fullscreen, the hover preview and the Studio pool work unchanged; a transcript can feed another transcriber | a transcript-only card; widening the asset kinds |
| A generated clip is written ONCE to `<appData>/python-models/<nodeId>.<ext>` for the worker; an asset's file is read in place; an ephemeral file refuses `NOT_READY` | the worker needs a path and the store's bytes have none; writing once keeps re-runs free; a browser-session file has no bytes on disk | streaming bytes over stdin |
| The card's progress / status live in node data as background patches while the run is the kernel's | the card shows the worker's note without a run-registry subscription; the run row stays the audit; a status patch never snapshots (I5) | a store of run views in the plugin |
| Progress is coalesced to at most five patches a second (the last always lands) | a GPU reports many segments a second; each patch is a store write and a card render | patching per line |
| `placeTranscript` takes ONE snapshot for the card and its result edge | one user action (Run) = one undo step; the result edge is not deletable, so the provenance stays | a snapshot per mutation |
| Failures patch the card `failed` with the sentence; a cancel patches it back to `idle` | a cancel is not a failure; the docs promise the card says why | one "error" state for both |
| The Transcribe card is a fixed-height layout that never reflows between states | a running state that squeezes the rows makes the card jump | a layout that grows with the status box |
| The Transcribe card's fields are disabled while running | the worker already has the parameters; changing them mid-run would lie about the result | live changes |
| `py.setParams` is `undo: "none"` | the three pills are settings, like every settings control | an undo step per select |
| `py.setAudioProps` stores 1 / false as absent and snapshots only when a value changes | a default is not data; a no-op commit must not add an undo step | writing every value |
| The Audio section shows In / Out read-only; the trim is written by the timeline under the canvas when the clip's edges move | In / Out live on the timeline, not in a slider | trim sliders in the Inspector |
| Sliders keep their live value in `useLiveEdit` and commit ONE command on release (`speed.set`, `py.setAudioProps`) | one drag = one snapshot (I19); the AudioView follows the live value without a store write | a store write per pointer move |
| The Audio card lights its played part from `usePlayhead` rounded to a tenth of a second, only while selected with the Inspector open | ten redraws a second at most; an unselected card never subscribes to the playhead | a per-frame subscription |
| The word strip follows the hover preview's `currentTime` at about 15 Hz through a `requestAnimationFrame` loop | the lit word must move with the picture; 15 Hz is enough for words and cheap | React state per frame; a `timeupdate` listener (4 Hz, too coarse) |
| The hover preview registers in the video slot (`useVideoSlot("canvas.hover")`) | one hover decoder app-wide (I9 / I17) | a free-running `<video>` |
| The Studio reads words duck-typed (`data.words` + `sourceNodeId`; `wordsFor` picks the newest by `transcribedAt`) and never names the plugin | a plugin literal in another plugin couples them; a transcript from any future source with the same shape works | importing python-models from the Studio |
| The captions lane lights the current word from `useTimeline.subscribe` with a binary search | nothing subscribes React to the playhead per frame (the playback rule) | a rendered `active` index |
| The Inspector toolbar and the right-click menu offer the plugin's commands by `hasCommand` / `commandTitle` only | core names no plugin (the provider-isolation stance); a disabled plugin makes the buttons vanish | type checks or imports in the Inspector |
| `py.transcribeVideos` builds the whole chain in ONE snapshot and starts one run per transcriber; the worker queues them | one right-click = one undo step; the queue keeps the machine usable | parallel tasks on the worker |
| SRT prefers the worker's segments; `linesFromWords` (0.8 s pause, 42 characters, 5 s) is the fallback | Whisper's sentence breaks read better than any heuristic; a words-only result still exports | always re-lining |
| `py.exportSrt` is UI-only; an agent reads `py.transcriptSrt` | writing a file needs a path the user picks (the fs scope) | an agent-visible export to a fixed folder |
| Off the desktop, or without the worker, the command refuses `NOT_AVAILABLE` with the Processes row's own sentence and the card shows it | one honest sentence in three places (row, card, error) — never "something went wrong" | a silent no-op; a browser-side model |
| Everything registers in `activate(ctx)` through the context and nothing at module evaluation | disabling the plugin must remove the data types, node types, commands, section and listener; the host removes them on deactivate | module-level registrations |
| The plugin's settings (`model`, `separateVocals`) are the defaults for NEW cards; a card's own non-`auto` value wins | a card carries its own parameters so a recipe replays the same way | a global-only model choice |

## Rules that must hold

- **I1 / C1** — browser mode keeps working: `getWorkerClient()` is null there, `py.transcribe` and `py.info` refuse `NOT_AVAILABLE` with a sentence, nothing crashes. `tests/pythonModels.test.ts` runs the refusal.
- **I11 / I16 / C24** — the Audio card and the Word-timeline card are references: `mirrorMedia` copies fields, never bytes. The one file written under `<appData>/python-models/` is for the worker to open, never for display; it is written once.
- **I9 / I17** — the Word-timeline card's hover `<video>` is the one hover decoder (`useVideoSlot`); the Audio card draws a canvas, never a decoder.
- **I18** — every control on the three cards and in the Audio section dispatches a schema'd command (`py.*`, `speed.set`, `gen.run`, `run.cancel`).
- **I19** — a slider drag lives in `useLiveEdit` and commits once.
- **I5 / C5** — `status`, `progressPct`, `progressNote`, `error`, `lastResultNodeId` are background patches (`updateNodeData`, no snapshot); Run, insertAudioNode, placeTranscript, setAudioProps snapshot exactly once.
- **I13** — the transcription is a kernel run started through `ctx.runs` (or the executor's run); logs go through `ctx.log`; the run row is the audit.
- **C23** — the page never names an interpreter, a script or an argument; Rust discovers the venv; `PYTHON_WORKER_EXE` is the only override and it is an environment variable of the app process, not a setting.
- **C29** — a throwing executor is contained by the host: the run fails, the card says why, the app stays up.
- **C22** — the plugin's tests run in Node through the real plugin host with a fake worker; the pure helpers (`wordIndexAt`, `toSrt`, `linesFromWords`, `mirrorMedia`) have no DOM.
- **C14** — an `ephemeral` handle refuses transcription with `NOT_READY` ("save it first") rather than a dead path on the worker.
- The wire's authority is `worker.ts`; `PYTHON_WORKER_KINDS` names what the Python worker answers; the Rust supervisor and the Python script mirror the shapes.
- The Windows stdin reader stays a poll. Any future Python worker keeps `_stdin_lines`.
- No other plugin imports `python-models`; the Studio reads words by shape.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/plugins/python-models/manifest.ts](../../src/plugins/python-models/manifest.ts) | the plugin manifest: id `python-models`, namespace `py`, the eleven command names, the two settings, the Audio inspector section, the docs entry |
| [src/plugins/python-models/index.ts](../../src/plugins/python-models/index.ts) | `activate(ctx)`: data types, node types + components + the executor, commands, the Audio section, the `canvas.edgeCreated` listener |
| [src/plugins/python-models/nodeTypes.ts](../../src/plugins/python-models/nodeTypes.ts) | `PY_DATA_TYPES` (`sound`, `transcript`), the three node manifests with ports / defaults / agent hints / dock entry, `WHISPER_MODELS` / `LANGUAGES` / `VOCALS` |
| [src/plugins/python-models/commands.ts](../../src/plugins/python-models/commands.ts) | the `py.*` commands, `audioCardData`, the right-click chain builder |
| [src/plugins/python-models/executor.ts](../../src/plugins/python-models/executor.ts) | `transcribeExecutor` / `transcribeNode`: `sourceVideoOf`, `filePathFor`, `pythonUnavailableReason`, the worker request with coalesced progress and cancel, `placeTranscript` |
| [src/plugins/python-models/transcript.ts](../../src/plugins/python-models/transcript.ts) | the result shapes, `wordIndexAt`, `fmtSrtTime`, `linesFromWords`, `toSrt`, `MIRRORED_FIELDS` / `mirrorMedia` |
| [src/plugins/python-models/nodes/PyAudioNode.tsx](../../src/plugins/python-models/nodes/PyAudioNode.tsx) | the Audio card: the waveform stage, the chips, the lit played part |
| [src/plugins/python-models/nodes/PyTranscribeNode.tsx](../../src/plugins/python-models/nodes/PyTranscribeNode.tsx) | the Transcribe card: fields, status box, Run / Cancel |
| [src/plugins/python-models/nodes/PyTranscriptNode.tsx](../../src/plugins/python-models/nodes/PyTranscriptNode.tsx) | the Word-timeline card: poster / hover preview, the chips, Copy SRT, the strip |
| [src/plugins/python-models/nodes/WordTimeline.tsx](../../src/plugins/python-models/nodes/WordTimeline.tsx) | the pure word strip |
| [src/plugins/python-models/AudioSection.tsx](../../src/plugins/python-models/AudioSection.tsx) | the Inspector's Adjust › Audio section (In / Out, Speed, Volume, Mute) |
| [src/plugins/python-models/docs/index.md](../../src/plugins/python-models/docs/index.md) | the plugin's Docs Hub page (Agent-Skills format; mirrored into `.claude/skills/`) |
| [src-tauri/python/worker/broll_worker.py](../../src-tauri/python/worker/broll_worker.py) | the Python worker: the wire, the stdin poller, `_ticking`, the three kinds |
| [src-tauri/python/requirements.txt](../../src-tauri/python/requirements.txt) | faster-whisper, demucs, torch, torchaudio, numpy |
| [scripts/setup-python.mjs](../../scripts/setup-python.mjs) | makes `src-tauri/python/.venv` (`--cuda`) |
| [src-tauri/src/supervisor.rs](../../src-tauri/src/supervisor.rs) | `WorkerSpec`, `python_worker_spec`, `python_roots`, `find_python_exe`, `route_kind`, the supervise loop, `worker_task` / `worker_cancel` / `worker_kill` / `get_worker_info` |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) | `bundle.resources: ["python/worker/*"]` |
| [src/kernel/protocol/worker.ts](../../src/kernel/protocol/worker.ts) | the wire schemas, `PYTHON_WORKER_KINDS`, `PYTHON_WORKER_ID`, the supervisor event union |
| [src/kernel/workers/client.ts](../../src/kernel/workers/client.ts) | the per-worker task client: `available`, `workerFor`, `request`, `cancel` |
| [src/platform/workerBridge.ts](../../src/platform/workerBridge.ts) | the Tauri transport (`worker://event`, `worker_task`, `worker_cancel`, `get_worker_info`, `worker_kill`) |
| [src/worker/wiring.ts](../../src/worker/wiring.ts) | boots the client, narrates to the Terminal, emits `worker.statusChanged`, seeds the table |
| [src/worker/workersStore.ts](../../src/worker/workersStore.ts) | the Processes Workers table (one row per worker, the honest `reason`) |
| [src/commands/defs/worker.ts](../../src/commands/defs/worker.ts) | `worker.kill` |
| [src/plugins/processes/ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx) | the Workers section: state, pid, CPU, RSS, restarts, Kill |
| [src/canvas/dataTypes.ts](../../src/canvas/dataTypes.ts) | the core `audio` data type and the `asset` union |
| [src/kernel/media/pool.ts](../../src/kernel/media/pool.ts) | `isReadyAudio`, `handleOf`, the pool's `meta.kind` |
| [src/kernel/registry/inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) | `mediaTypeOf` (answers `audio`), `sectionApplies` (`media` excludes sound) |
| [src/media/AudioView.tsx](../../src/media/AudioView.tsx) | the Inspector's sound preview; `drawWave` |
| [src/media/waveform.ts](../../src/media/waveform.ts) | `getPeaks`: peaks cached per media URL, size-checked, idle-decoded |
| [src/inspector/InspectorPanel.tsx](../../src/inspector/InspectorPanel.tsx) | the toolbar's Transcribe / Copy SRT / Save .srt rows by `hasCommand` |
| [src/canvas/FlowCanvas.tsx](../../src/canvas/FlowCanvas.tsx) | `audioItems`: the right-click Extract audio / Extract audio & transcribe rows |
| [src/plugins/studio/canvasSequences.ts](../../src/plugins/studio/canvasSequences.ts) | `wordsFor`, `wordAt` (duck-typed) |
| [src/plugins/studio/CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) | selects the captions for the strip under the canvas |
| [src/plugins/studio/timeline/TimelineEditor.tsx](../../src/plugins/studio/timeline/TimelineEditor.tsx) | the captions lane and its lit word |
| [tests/pythonModels.test.ts](../../tests/pythonModels.test.ts) | activation through the real host, the automatic Audio card, placement, the helpers, the off-desktop refusal |
| [tests/audioMedia.test.ts](../../tests/audioMedia.test.ts) | sound as media: the pool, `mediaTypeOf`, the Library's audio extensions, the audio track |
| [tests/workerClient.test.ts](../../tests/workerClient.test.ts), [tests/workerWiring.test.ts](../../tests/workerWiring.test.ts) | the client's state machine and the boot wiring |
| [docs/handbook/workers.md](../../docs/handbook/workers.md) | the handbook page on workers (the media worker, the table, the Python worker) |

## Things that trip people up

- **Importing torch at the top of `broll_worker.py`.** The hello then takes seconds, the supervisor flags the worker unresponsive, and a missing package kills the worker instead of one task. Import inside the handler.
- **Replacing `_stdin_lines` with `for line in sys.stdin`.** On Windows the next task hangs at its first C-extension import. Keep the poll.
- **Pointing the app at a PATH python or adding an interpreter setting.** Rust refuses by design (C23). Make the venv with the script or set `PYTHON_WORKER_EXE` in the environment the app is launched from.
- **Editing `requirements.txt` and forgetting to re-run `setup-python.mjs`.** The venv does not update itself.
- **Running `--cuda` and still seeing `device: cpu` in `py.info`.** The script's last lines say whether torch sees the GPU; check `nvidia-smi` and the driver. Without the uninstall step pip keeps the CPU torch — the script does it for you.
- **Expecting two Runs to transcribe in parallel.** The worker runs one task at a time; the second waits in its queue and its card sits at "preparing the audio source" (1 %) until the worker starts it and the first progress line arrives.
- **A run that seems stuck at "downloading …".** It is not: the ticker reports the cache size every 2 s; large-v3 is 3 GB. Pick turbo for a CPU.
- **Copying bytes into the Audio card "so it has its own audio".** It is a reference on purpose (I16); the pool, the Library and the sequences take it because of `kind: "audio"` + `status: "ready"` + a handle, not because of bytes. An Audio card whose video is gone shows "The video this audio came from is gone."
- **Reading the words in the Studio by importing the plugin.** Use the shape: `data.words` with `sourceNodeId`, through `wordsFor`.
- **Subscribing a card to `usePlayhead` every frame.** The Audio card rounds to a tenth of a second and only while selected; the caption lane uses `useTimeline.subscribe`. A per-frame React subscription is the 2 fps timeline.
- **Snapshotting a progress patch.** `patch()` in the executor is a background write; only the user's action and the result placement snapshot.
- **Calling `client.request("transcribe")` with the default timeout.** It is 30 s; a transcription passes four hours and an `AbortSignal` so cancel reaches the worker.
- **Adding a fourth data type for a new model's output without registering it from `activate`.** A module-level registration survives a disable.
- **Testing the plugin without deactivating it in `afterEach`.** The registries are global; a failed assertion leaks the plugin into the next test.
- **A Windows console flashing per spawn in a release build.** The supervisor passes `CREATE_NO_WINDOW`; a new `WorkerSpec` must go through the same `Command` setup.

## Terms for the glossary

- **worker** — a separate OS process the app supervises and talks to over NDJSON; the media worker and the Python worker.
- **supervisor** — the Rust module that spawns, watches, restarts and routes tasks to every worker.
- **kind** — the name of a task type a worker answers; declared in its hello, used for routing.
- **hello** — a worker's first line: id, kinds, pid, version.
- **heartbeat** — a worker's 500 ms liveness line; three missed = unresponsive (a flag, not a kill).
- **venv** — a private Python environment; the app's is `src-tauri/python/.venv`, made by `scripts/setup-python.mjs`.
- **Python worker** — `broll_worker.py`, the interpreter Rust discovers in the venv; answers `pyInfo`, `probeAudio`, `transcribe`.
- **Whisper** — the speech-to-text model, run through faster-whisper with word timestamps.
- **Demucs** — vocal separation (`htdemucs`) run before Whisper for songs.
- **PyAV** — the in-process audio decoder that reads a video file's sound; no ffmpeg program needed.
- **Audio card** — `py.audio`: a video's sound as a card, mirroring the video's bytes with `kind: "audio"`.
- **Transcribe card** — `py.transcribe`: the model card; Run, progress, Cancel inside a kernel run.
- **Word-timeline card** — `py.transcript`: a video card that also carries `words[]`, with the word strip under the picture.
- **word timestamp** — `{ text, start, end, prob }`: one spoken word and its seconds.
- **sound** — the data type union audio | video that a transcriber's input accepts.
- **mirror (media)** — copying a card's media fields so a new card references the same bytes.
- **captions lane** — the row of lit words the timeline under the canvas draws for a card with a transcript.
- **SRT** — SubRip subtitle text; `py.transcriptSrt` renders it, `py.exportSrt` saves it.
- **background patch** — a store write without an undo snapshot; a card's progress and status.
- **`PYTHON_WORKER_EXE`** — the one environment-variable override for the interpreter; a file that must exist.
