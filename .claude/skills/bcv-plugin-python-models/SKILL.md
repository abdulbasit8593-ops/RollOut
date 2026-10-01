---
name: bcv-plugin-python-models
description: Explains the Python model nodes of B-Roll Canvas — the Transcribe card (Whisper word timestamps with Demucs vocal separation for songs, run on this computer through the Python worker), the Audio card a connected video gets automatically, the Word-timeline card (a video card carrying every word's start and end, with the word strip under the picture and SRT export from the Inspector's toolbar), the eleven py.* commands, and how the Python environment is set up; use when transcribing on the laptop, reading words with an agent, or adding another local model node.
---
<!-- AUTO-SYNCED from src/plugins/python-models/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Python models (`python-models`)

## Purpose

This plugin holds the *model nodes* that run on THIS computer instead of a cloud service. A *model node* is a card on the canvas that sends media to a local machine-learning model and places the result as a new card. The first model is transcription: turning speech (or a song's lyrics) into words with a start and an end time for every word.

We want a transcription that a laptop can run, that handles songs (the vocals separated from the music first), that never freezes the app while it works, and that leaves its result on the canvas as an ordinary video card so the Inspector, the fullscreen viewer, the Studio pool and the sequences take it without special cases.

We achieve this through the *Python worker* — `src-tauri/python/worker/broll_worker.py`, a Python process that the Rust supervisor spawns and talks to over NDJSON (one JSON message per line), like the media worker — and three node types: the **Audio** card (a video's sound), the **Transcribe** card (the model, with its settings and a Run button), and the **Word-timeline** card (the result). Every gesture on them is one of eleven `py.*` commands, so an agent can transcribe a video and read its words the way a person does.

The pattern generalises: another local model (translation, text-to-speech, …) is a new task *kind* in the worker plus a card in this plugin.

**In one sentence:** model nodes that run on *this* computer — the Python worker answers them, and the first model is transcription.

## Words first

- **Transcribe card** (`py.transcribe`, category generators; the dock's **Transcribe** button) — the model node. Connect a video (or an Audio card), pick a model / language / vocal separation, press **Run**. It runs as a kernel run (Processes shows it, Cancel stops the task on the worker), with the worker's progress on the card: the header's status pill always shows (Idle · Queued · 1 ahead · Transcribing 42% · Not responding · Done · 812 words · en · Failed · Interrupted — all read from the run and the card's `lastRun`, never from words in its data), the line under the three settings says the longer words (the worker's note, the failure's reason, what to do next), and while a run is live the settings are locked, **Run** is disabled and **Cancel** shows. If the app closes during a run, the card reads **Idle** after the restart with Run enabled (the run never ended, so no outcome was recorded); a save from before status words left node data reads **Interrupted**. A transcription keeps going when you switch to another canvas: when it ends, the word card and the transcriber's outcome (Done · N words, or Failed with the reason) are written into the canvas it was started on, so you find them there when you come back. The card is 300 × 220. While a card's run is live, a second Run (or `py.transcribe`) on the SAME card is refused with `BUSY` — cancel it or wait; another Transcribe card queues behind it on the worker: its run reads **queued · 1 ahead** in Processes (the lane `worker:python-worker`) and turns **running** only when the worker takes the task (its `started` line).
- **Audio card** (`py.audio`, category media) — the sound of a video, drawn as a waveform. When you connect a video straight into a Transcribe card, the plugin inserts an Audio card between them (`py.insertAudioNode`, dispatched from `canvas.edgeCreated`) — the model reads the audio, the card shows you what it reads. It mirrors the video's own bytes (a reference, never a copy). The card (300 × 150) draws the clip's **stored waveform** — never a decode of the file on the canvas — with the played part lit while the Inspector plays it; its header names it and shows muted / speed / volume / length, its footer says which video it came from (an older card with no bytes of its own draws its video's waveform).
- **Word-timeline card** (`py.transcript`, category results) — the result: a VIDEO card (it mirrors the source's media and poster through `mirrorMedia`, so it plays on hover, goes fullscreen and files into the Library; the Studio's pool takes the source video, not this card) that carries every word's start and end (`data.words[{text, start, end, prob}]`, `data.segments`, `data.language`). Its box is the old one (320 wide, the picture at most 1.2 × its width, 16:9 until the size is known) with the header on top and the 64 px **word strip** under the picture: each word a block on the time axis, drawn ONCE into a picture the card keeps (no element per word), with the spoken word, the played part and the cursor lit while the hover preview plays (they follow the hover clock directly — no re-render per frame). The header shows one chip: the language, the word count, and "vocals" when Demucs ran. A hovered or selected card has a **Copy SRT** button in the strip and a **fullscreen** badge; the Inspector's toolbar offers **Copy SRT** and **Save .srt…** for any card that carries words.
- **Whisper** — OpenAI's speech model, run through `faster-whisper` (CTranslate2) with `word_timestamps`. `large-v3` is the best; `large-v3-turbo` is much faster on a CPU; `auto` picks large-v3 on a CUDA GPU and turbo otherwise; `medium`, `small` and `base` are the small choices. The first run of a model downloads it (large-v3 ≈ 3 GB, turbo ≈ 1.6 GB).
- **Demucs** — separates the vocals from the music (`htdemucs`) so a song's lyrics are transcribed without the instruments. `auto` runs it when it is installed (the best choice for songs); `on` insists; `off` transcribes the mix.
- **Python worker** — a Python interpreter Rust discovers in `python/.venv` next to the app (the resource folder, or `src-tauri/python/.venv` in a debug build) or through `PYTHON_WORKER_EXE`; never a PATH python, never named by the webview (C23). It decodes the video's audio itself (PyAV) — no ffmpeg on the machine. Its task kinds are `pyInfo`, `probeAudio`, `peaks` (a clip's waveform, streamed — what the Audio card draws, stored once as a `peaks:` record) and `transcribe`; the first three run on a LIGHT runner thread, so a waveform never waits behind a transcription.

## Set-up (once)

1. Install Python 3.10 or newer (python.org, tick "Add to PATH").
2. `node scripts/setup-python.mjs` — makes `src-tauri/python/.venv` and installs `src-tauri/python/requirements.txt` (faster-whisper, Demucs, torch CPU). **With an NVIDIA GPU: `node scripts/setup-python.mjs --cuda`** (the CUDA 12.6 torch; `--cuda=cu130` for a newer index; re-running it on a CPU venv swaps torch — pip would otherwise keep the CPU one). The script's last lines say whether torch sees the GPU.
3. Restart the app. **Processes → Workers** lists `python-worker` (running) — or the honest reason it is not.
4. `py.info` (the palette, or an agent) says what the environment can do: the Python, whether faster-whisper and Demucs import, CUDA, the threads it uses, the models already downloaded.

## Using it

**The short way:** right-click a video card (or a selection of videos) → **Extract audio & transcribe** (`py.transcribeVideos`). Each video gets its Audio card and a Transcribe card to its right, the transcriptions start at once, and the Word-timeline cards appear as they finish (the original video stays where it is). **Extract audio** alone (`py.extractAudio`) gives just the Audio card. The Inspector's toolbar has the same microphone button for the shown video.

**By hand:**

1. Drop / generate a video on the canvas. Click **Transcribe** in the dock (or drag it where you want it) — `py.addNode`.
2. Connect the video's output into the Transcribe card's input — an **Audio** card appears between them.
3. Pick the model (Auto is fine), the language (Auto detects, or one of fourteen languages), vocals (Auto = separate for songs when Demucs is there) — `py.setParams`. Press **Run**.
4. Watch the progress on the card (loading the model, separating the vocals, transcribing with the word count). Cancel with the card's **Cancel** or in Processes.
5. The **Word-timeline** card appears to the right. Hover it to play; the lit word follows. The Inspector shows the video and offers Copy SRT / Save .srt….

## Settings

The plugin declares two settings (Settings → Plugins → Python models): **Whisper model** (`model`, default `auto`) and **Separate vocals (Demucs)** (`separateVocals`, default `auto`). They are the defaults for a card whose own setting says `auto`; a card's own choice overrides them.

## Commands (`docs/handbook/command-catalog.md` has the rows)

`py.addNode {type, pos?}` · `py.setParams {nodeId, patch}` (model / language / separateVocals; not undoable, like the pills) · `py.insertAudioNode {edgeId}` · `py.setAudioProps {nodeId, volume?, muted?}` (an Audio card's volume 0…2 and mute; one undo step) · `py.extractAudio {nodeIds}` · `py.transcribeVideos {nodeIds, run?}` · `py.transcribe {nodeId}` (= `gen.run` on the card; desktop only) · `py.getTranscript {nodeId}` → words / segments / language · `py.transcriptSrt {nodeId}` → SubRip text · `py.exportSrt {nodeId}` (UI-only: a save dialog) · `py.info`. Eleven in all (`PY_COMMAND_NAMES` in `manifest.ts`); every one but `exportSrt` is agent-visible.

## Data types and ports

The plugin registers two data types: `sound` = audio | video (the transcriber's input, so a video connects directly) and `transcript` (the words). `audio` (a clip's sound) is a core data type (`src/canvas/dataTypes.ts`), shared with audio asset cards. Ports: the Audio card takes `video` and gives `audio`; the Transcribe card takes `sound` and its output is kernel-owned (result edges only); the Word-timeline card's input is kernel-owned and its output is `video`.

## The Audio card

The Audio card carries its video's bytes (mirrored fields — a reference, never a copy) with `kind: "audio"` and no status word — it is ready exactly when the mirrored bytes are (a handle, metadata read, not broken) — so it is MEDIA everywhere: it joins the Studio pool (the Media tab, Audio › Extracted), lands on a sequence's audio track (a right-click *Edit in sequence*, a drop on a timeline), files into the Library (*Send to Library*), and **double-click plays it in the Inspector** — the AudioView: a dark stage with the waveform, the played part lit, a play button, a click to seek; the strip under the canvas shows its timeline and follows the playback. The card itself draws a large mirrored waveform on a dark stage, its length, speed and mute chips, and where it came from. The Inspector's **Adjust › Audio** section (registered for the `audio` data type, so an audio asset gets it too) sets In / Out (`trim.set`), Speed (`speed.set`), Volume and Mute (`py.setAudioProps` — one undo step); a sequence made from the card carries the volume and mute. A card without mirrored bytes reads its source video's bytes.

## How to extend it

Another local model (translation, TTS, …) is a new task kind in `broll_worker.py` (`KINDS`, a `kind_<name>` function that reports progress through `task.progress`) plus a node type and a card in this plugin, registered from `activate(ctx)` — the same shape as transcription. Heavy imports go INSIDE the task so the worker's hello stays fast.

## Decisions

| Decision | Why | What we rejected |
| --- | --- | --- |
| The transcriber's input is a UNION `sound` = audio \| video, and the plugin REPLACES a video edge with video → Audio card → transcriber on `canvas.edgeCreated` | Attaching a video must create the audio node automatically — the union lets the drag land, the rewrite gives the card; one undo step | Refusing videos; a hidden audio node |
| The Audio card MIRRORS its video's bytes (`kind: "audio"`, no status word — readiness is the mirrored handle, `isReadyAudio`); audio extraction happens in the worker (PyAV) | No second copy of the media (I16), no ffmpeg on the machine, no WebAudio decode of a whole video in the page; one duck-typed predicate (`isReadyAudio`) lets the pool, the Library and the sequences take it without naming the plugin | A WAV written by the webview; a real extraction that copies bytes |
| The Word-timeline card IS a video card (mirrored media fields + words), category results, out port `video` | Mirroring makes the Inspector, fullscreen, the Library and the Studio pool work unchanged | A transcript-only card; widening the asset kinds |
| The card shows its words (the word strip); the Inspector offers Copy SRT / Save .srt in its toolbar, by `hasCommand`, and no Words section | One place for the words; toolbar buttons vanish with the plugin | A Words Inspector section listing every word |
| `audio` is a core data type; the plugin registers only `sound` and `transcript` | Audio asset cards from the Library need the type without this plugin | A plugin-owned `audio` type |
| The Inspector's Audio section is registered for the `audio` data type | Every sound card — an Audio card or an audio asset — gets In / Out / Speed / Volume / Mute | A section keyed on the node type |
| A generated clip is written ONCE to `<app data>/python-models/<nodeId>.<ext>` for the worker; an asset's file is read in place | The worker needs a path; the store's bytes have none; writing once keeps re-runs cheap | Streaming bytes over stdin |
| The Python interpreter is discovered by Rust from fixed roots or `PYTHON_WORKER_EXE`; never a PATH `python`, never a path the webview names | C23: the webview must stay unable to run programs; a PATH python with unknown packages is not a worker | A `python.interpreter` setting; `tauri-plugin-shell` |
| The venv is NOT bundled; the script is a resource and the user runs `scripts/setup-python.mjs` | Torch and the model weights are gigabytes and hardware-specific (CPU / CUDA wheels); a bundle cannot choose | PyInstaller one-file; bundling a CPU venv |
| The worker imports torch / faster-whisper / Demucs INSIDE a task | The hello must arrive in milliseconds; a missing package should fail one task with an install hint, not the worker | Importing at start |
| The worker runs BELOW NORMAL priority and caps its maths at half the logical cores minus one | A transcription at normal priority on every core froze the app and the laptop | Throttling inside the model loop |
| Tasks run ONE AT A TIME on a worker thread; a second Run waits in the worker's queue | The heartbeat never stops while a task runs; two models at once would starve each other | Parallel tasks |
| The worker POLLS stdin on Windows (PeekNamedPipe + ReadFile of the available bytes, every 15 ms) | A blocking stdin read in any thread blocks C-extension DLL loads in every other thread on Windows | Pre-importing every heavy module; reading on the task thread |
| Long stages tick a progress line every 2 s (a model download shows bytes of the expected size) | The kernel marks a running run **Stalled** after 2 minutes without a progress tick (`STALE_AFTER_MS`); a 1.6 GB download is silent otherwise | Raising the kernel's threshold |
| The run and the card take at most five progress updates a second (the last one always lands) | A GPU reports many segments a second; the card must not re-render for each | Forwarding every message |
| The card's live state is the RUN's (queued until the worker's `started` line, progress through `run.progress`, the worker's heartbeat verdict as the run's `unresponsive` flag) and its outcome is the host's `lastRun`; the executor writes nothing into node data | A reload, an undo or a canvas switch can never leave a stale "running" on the card, and a progress tick moves no canvas-store write (the shell reads the run by node) | Progress / status words in node data as background patches |
| `py.transcribe` runs through the host's `executeNode` (`rethrow`, the result's `value`), the same path as the card's Run | One path: BUSY refuses a second run on the card whichever door started it, and the outcome is settled once | A second `ctx.runs.start` path in the command |
| A missing Python worker is a thrown `NOT_AVAILABLE`; the host settles the card failed with its sentence | The card and the command say the same reason; the executor never writes a failure word | Patching the card's data before refusing |
| The card's Run settles through the host (the executor returns its note and word card; the host writes `lastRun`), and the word card is placed on the canvas the run STARTED on — the stored document when the user switched away | A transcription that ends after a canvas switch must not be lost or land on the wrong canvas | Failing with "the transcriber left the canvas"; placing on whatever canvas is open |
| A transcription's timeout is four hours; a cancelled run cancels the task on the worker | A long clip on a CPU can take an hour; a timed-out or cancelled task must not keep the worker busy | A short timeout; killing the worker |
| `py.setParams` is not undoable | It matches the settings pills on the card | A snapshot per pill change |
| The words are duck-typed (`data.words` + `sourceNodeId`) by the strip under the canvas | A plugin literal in the Studio would couple the two plugins | Importing python-models from the Studio |
| Another local model is a worker kind + a card in this plugin | One shape for every local model | A plugin per model |

## Honest limits

- The worker's Python environment is NOT bundled — torch and the model weights are gigabytes and hardware-specific; the set-up script is the way, and a missing venv is reported as such on the card and in Processes.
- The first run of a model downloads it (large-v3-turbo ≈ 1.6 GB, large-v3 ≈ 3 GB) — the card shows "downloading … 412 MB of 1.62 GB" every 2 s; nothing is stalled.
- The worker never freezes the app: it runs below normal priority with half the cores minus one (the app keeps the rest), and the card takes at most five progress updates a second. A long clip still takes long — watch the run in Processes.
- One transcription at a time per worker (a second Run waits in the worker's queue). A long clip on a CPU with large-v3 can take a long time — turbo is the practical CPU choice; the card's progress shows where it is.
- The word strip lights words from the hover preview's time.
- `py.transcribe` is desktop only; the browser build has no worker (NOT_AVAILABLE names what is missing).

