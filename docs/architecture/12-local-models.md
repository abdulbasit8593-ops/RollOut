# 12. Local models: the Python worker, transcription, the Audio, Transcribe and Captions cards

## Purpose

Some models should run on the user's own computer: no upload, no bill, no account. The first of them is *transcription* — turning the speech in a clip into words, each with the second it starts and the second it ends. Words with timestamps are the raw material of B-roll: a caption lane on the timeline, a subtitle file, and a way for a document or an AI agent to say "put this clip over the sentence about the river". The Transcribe card is the seed of that Documents / agent integration.

The goal is that a heavy model (Parakeet, Whisper, Demucs) runs on the laptop **without the app ever freezing**, that the words land on the canvas as ordinary cards the rest of the app already understands, that a card **always tells the truth** about its work (queued behind another transcription, transcribing 42 %, not responding, done, failed — and nothing stale after a reload), and that the Python environment — gigabytes of wheels and weights that differ per machine — is set up honestly rather than pretended.

How we achieve it: a Python *worker* (a separate process speaking the app's NDJSON worker wire) is spawned and supervised by Rust like every other worker; the Rust side *discovers* the interpreter in a fixed venv, so the page never names a program to run. The worker has two task lanes, so a waveform never waits behind a four-hour transcription. The `python-models` plugin (namespace `py`) contributes three node types drawn by the shared node shell ([chapter 6](06-the-canvas.md)) — the **Audio card** (a video's sound, a reference to the video's own bytes), the **Transcribe card** (the model, with Run / Cancel and a status pill that always shows) and the **Captions card** (the words with their times, the subtitle cues and the `.srt` file the run wrote — not a video) — plus eleven `py.*` commands, so every gesture is a command an agent can dispatch. The default speech model is NVIDIA's Parakeet-TDT v3, run through `onnx-asr` on ONNX Runtime (the GPU when the CUDA libraries are installed, else the CPU); Whisper stays for the languages Parakeet does not know. A transcription is ONE kernel run opened by the plugin host: it waits *queued* in the Python worker's lane until the worker really takes the task, its progress lives in the run registry, and its outcome is written once onto the card's `lastRun` by the kernel's terminal writer — the plugin itself writes nothing into a card's data but the captions card it places. The worker says hello in milliseconds because it imports torch only inside a task, ticks progress every two seconds during a download, runs below normal priority on half the cores, and answers `cancel`. The Studio reads the words duck-typed (`data.words`) to draw its caption lane; it never names the plugin.

## Words you need

| Term | Meaning |
| --- | --- |
| worker | a separate OS process the app talks to over stdin / stdout; if it crashes the app does not |
| supervisor | the Rust code (`supervisor.rs`) that spawns every worker, watches its heartbeat, restarts it and forwards its lines to the page |
| NDJSON | "newline-delimited JSON" — one JSON object per line; the worker wire |
| kind | the name of a task a worker answers (`transcribe`, `peaks`, `pyInfo`); a worker lists its kinds in its `hello` line |
| hello | the first line a worker prints: its id, its kinds, its pid, its version |
| `started` line | the line the Python worker prints when a task leaves its queue and really begins; the run moves from Queued to Transcribing on it |
| heartbeat | a line every 500 ms that says "still alive"; three missed beats flag the worker *unresponsive* |
| heavy lane / light lane | the Python worker's two runner threads: the heavy one runs `transcribe` and `seedFault`, the light one runs `pyInfo`, `probeAudio`, `peaks`, `frameSheet`, `compareImages` and `scanVideo` beside it |
| venv | a Python "virtual environment": a private folder with its own interpreter and packages, here `src-tauri/python/.venv` |
| Parakeet | NVIDIA's Parakeet-TDT 0.6B v3, the default speech model: 25 European languages with word timestamps; the worker calls it `parakeet` (`PARAKEET`) |
| `onnx-asr` | the Python package that runs Parakeet; it loads the model from the Hugging Face hub (`PARAKEET_ONNX`, about 2.5 GB on the first run) and gives tokens with their start times |
| ONNX Runtime | the engine `onnx-asr` computes on: `onnxruntime-gpu` (CUDA) or `onnxruntime` (CPU) — exactly one of the two is installed |
| Silero VAD | a small voice-activity model `onnx-asr` ships; it cuts long audio at silences into pieces of at most 25 s, because Parakeet takes short pieces |
| Whisper | OpenAI's speech-to-text model; the app runs it through `faster-whisper` (a CTranslate2 build) with word timestamps, for the languages Parakeet does not know or when a card asks for it |
| Demucs | a model that separates a song into stems (vocals, drums, …); the app uses the `htdemucs` vocal stem so lyrics transcribe without the instruments |
| PyAV | Python bindings for FFmpeg's libraries, shipped inside `faster-whisper`; it decodes a video file's audio in-process, so no ffmpeg program is needed on the machine |
| CUDA | NVIDIA's GPU compute platform; the CUDA torch makes Whisper about ten times faster, and the `nvidia-*` pip libraries (CUDA 13) let ONNX Runtime's GPU build run Parakeet — measured: 177 s of speech in 7.9 s on the GPU, 22.7 s on the CPU |
| int8 / float16 | the number formats the model computes in — int8 on a CPU (small and exact enough), float16 on a GPU |
| word timestamp | a `{ text, start, end, prob }` record: one spoken word and the seconds it spans |
| SRT | SubRip subtitle text: numbered blocks of `hh:mm:ss,mmm --> hh:mm:ss,mmm` and a line of text |
| mirror | copying a card's *media fields* (`blobKey`, `path`, `posterKey`, size, length, colour) so a new card points at the same bytes — a reference, never a second copy; the Audio card does this |
| Captions card | `py.transcript`: the result card — the words, the subtitle cues (`segments`), the language and the path of the `.srt` file; it carries no media |
| cue | one subtitle: a start, an end and a line of text (`Segment`); the card shows its first three |
| `ChoiceMenu` | the shell's one list-of-choices menu, opened in the card's popover; the Transcribe card's three fields and a generator's aspect / duration menus use it |
| handle | a small record that says where bytes live (`{ src: "blob", key }` or `{ src: "file", path }`), never the bytes themselves |
| data type | the label on a port that decides which cards may connect (`video`, `audio`, `sound`, `transcript`) |
| executor | the function a node type registers so `gen.run` knows how to run that card inside a kernel run |
| executor host | the plugin host's `executeNode`: it opens the executor's run, settles the card's outcome and finishes the run |
| run | the kernel's record of one piece of work: status, progress, cancel — the Processes tab lists them |
| live run | a run that has not ended; a card's live state is `runRegistry.activeForNode(cardId)`, in memory only |
| run lane | the queue a run waits in; the transcription lane is `worker:python-worker`, and a queued run's place in it reads "Queued · 1 ahead" |
| `lastRun` | `node.data.lastRun`: how the card's last run ended (`{ status, at, runId?, kind?, error?, code?, note?, resultNodeId? }`), written only by the kernel's terminal writer |
| BUSY | the error a card with a live run gives a second run: "This card is already working." |
| node shell | the shared card frame that draws every card from its manifest (box, header, ports, status pill, badges, media layer); a type supplies a pure *still body* and an interactive *live body* |
| `CardWave` | the card media layer's waveform: a sound card's stored peaks, never a decode of its file on the canvas |
| peaks record | a stored `peaks:<mediaKey>` record: 640 numbers (2.5 KB) that draw one clip's waveform |
| play clock | a playhead that is not React state (`clocks.inspector`, `clocks.hover`, `clocks.transport`); views write themselves from it by hand |
| pool | the list of ready media cards on the open canvas that the Studio's Media pane and the timelines read (`ctx.media.pool()`) |
| captions lane | the strip of lit words the timeline under the canvas draws above the tracks when the card has a transcript |

## How it works

### The three cards and their ports

```text
  video card ──ref──▶ [ Audio card ] ──ref──▶ [ Transcribe card ] ──result──▶ [ Captions card ] ──▶ (transcript out)
  (any ready video)    py.audio               py.transcribe                  py.transcript
                       in: video              in: sound (= audio | video)    in: transcript (system)
                       out: audio             out: transcript (system)       out: transcript
```

Every one of the three is drawn by the node shell from its manifest (`PY_NODE_TYPES` in [nodeTypes.ts](../../src/plugins/python-models/nodeTypes.ts)); the plugin's bodies draw only what is their own. Every creator — `py.addNode`, `py.extractAudio`, `py.transcribeVideos`, `py.insertAudioNode`, the captions card's placement — goes through `createNode`, so a card's box always comes from its manifest. `py.addNode` without a `pos` lands the card at the middle of the screen (`screenToFlowPosition` of the window's centre), where a generator lands; a drag from the dock passes its own position.

```text
 py.audio 300 x 150                  py.transcribe 320 x 156                     py.transcript 320 x 200
┌──────────────────────────────┐   ┌──────────────────────────────────┐   ┌────────────────────────────────┐
│~ clip_01 · audio  1.5x  0:06 │   │(mic) Transcribe  [Transcribing 42%]│   │[CC] clip_01 · captions         │ bar header + ONE chip
│                              │   │ Transcribing · 42%               │   │               EN · 812 words   │
│  ▁▃▆█▆▃▁▂▅▇▅▂▁▃▆▃▁ (CardWave)│   │ 412 words · 37.0s of 88.0s       │   │ 0:00  Welcome back to the      │ the first three
│  the played part lit while   │   │ ━━━━━━━━━━━━━━━━━━━━╌╌╌╌╌╌╌╌╌╌╌ │   │ 0:04  river, where every       │ cues (time + text)
│  the Inspector plays it      │   │ (1 source)        [Cancel] [Run] │   │ 0:09  spring the water…        │
│                              │   ├──────────────────────────────────┤   ├────────────────────────────────┤
│ from clip_01.mp4             │   │[Parakeet ▾][Auto-detect ▾][Vocals: auto ▾]│ 36 cues · clip_01.srt  [⧉▾][⤓▾]│ the foot (+ Cues | Words
└──────────────────────────────┘   └──────────────────────────────────┘   └────────────────────────────────┘  and the menus on a live card)
  header chips: muted · speed ·      status pill "always" (verb Transcribing);    no media layer, no status pill,
  volume · length (py.audioChips)    the status block says the same in more       no hover clip: the source video
                                     words, with a determinate track while the    keeps the picture
                                     run reports; the actions row is live-only;
                                     the bar's pills open a ChoiceMenu
```

- **`py.audio` — the Audio card.** A fixed 300 × 150 box. Its data is the source video's media fields mirrored (`audioCardData` in `commands.ts` calls `mirrorMedia`) plus `name`, `sourceNodeId`, `kind: "audio"` and `durationSec` — no status word. Nothing is extracted on the page: the card points at the video's own bytes. Because it says `kind: "audio"` and its mirrored handle is usable media, one predicate — `isReadyAudio` in [pool.ts](../../src/kernel/media/pool.ts) (`isMediaReady`: a handle, no `needsProbe`, not `unreadable`, plus the kind) — lets it ride the Studio pool (`meta.kind: "audio"`), land on a sequence's audio track, file into the Library and play in the Inspector. The shell draws it from the manifest: a bar header (the `Waveform` icon, the derived name, the chips of `py.audioChips` — muted, speed, volume, the clip's length), no status pill, no badges, and the media layer `{ picture: "none", wave: true, sourceFallback: true }`: `CardWave` draws the clip's STORED waveform (a `peaks` need with `allowInPageDecode: false` — the card never reads or decodes its file), a dotted line until the waveform exists, and lights the played part from `clocks.inspector` while the Inspector plays this card. `sourceFallback` lets an Audio card that carries no bytes of its own draw its video's waveform through the graph index's `facts.source`. Its bodies draw only the footer: `AudioStill` says "from" and the video's name (or "The video this audio came from is gone."); `AudioLive` adds the tooltip. The Inspector's **Adjust › Audio** section (`AudioSection.tsx`, registered with `appliesTo: { dataTypes: ["audio"] }`) shows In / Out (read-only — the timeline under the canvas writes the trim when the clip's edges move), Speed (`speed.set`), Volume and Mute (`py.setAudioProps`). Every slider keeps its live value in `useLiveEdit` while dragged and commits one command on release.
- **`py.transcribe` — the Transcribe card.** Category `generators`, so the dock offers it (`ui.dock`: the Microphone button dispatches `py.addNode`). A fixed 320 × 156 box. Its input port is the union `sound` (`accepts: ["audio", "video"]`) so a video connects directly. Data: `model`, `language`, `separateVocals` — its settings and nothing else. The manifest declares `status: { pill: "always", verb: "Transcribing" }`, so the header's pill always shows the card's state, read from the run registry, else `lastRun`, else Idle: Idle · Queued · Queued · 1 ahead · Transcribing 42% · Not responding · Done · 812 words · en · Failed · Cancelled. The card reads like a generator. `TranscribeStill` (pure, six elements) draws the status block and the settings bar: the block is ONE element (`TranscribeStatus`) — the headline as its text ("Ready to transcribe", "Transcribing · 42%", "Done · 812 words · en", "Failed", "Interrupted"), the longer words from `transcribeStatusLine` in a `data-sub` attribute that CSS draws under it (the worker's progress note, the failure's reason, "Press Run — every word gets the moment it was spoken", "Its Audio card appears between them; then press Run"), and, while a run reports a percent, a 3 px determinate track along its bottom (`--pct`; it moves only when the registry reports, never an infinite animation); the bar (`.gen-bar.py-tx-bar`, the generator's bar rules) holds three static pills — the model (`MODEL_SHORT`: "Auto model", "Parakeet", "Whisper large-v3"…), the language, the vocals (`VOCAL_SHORT`: "Vocals: auto" / "Vocals: separate" / "Vocals: mix"). `TranscribeLive` draws the same block and bar, the bar's pills now buttons (`FieldButton`) that open the shell's popover with a `ChoiceMenu` of the values (`WHISPER_MODELS` / `LANGUAGES` / `VOCALS`, labelled by the long `MODEL_LABEL` / `LANGUAGE_LABEL` / `VOCAL_LABEL`; a pick is one `py.setParams`; a second press on the same field closes the menu; disabled while a run is live) — never a native `<select>`, whose browser popup drew outside the theme and was clipped by the card — plus the actions row between them (live only, as a resting generator shows no Run either): the source chip, Cancel (`run.cancel`) while the run is live and cancellable, and Run (`gen.run { genId }`), disabled while the run is live (`status.live`) or no source is wired in (`facts.inputConnected`, from the graph index). Both bodies share one metric (the block at the top, the bar at the bottom edge), so a still ↔ live swap moves no letter — selection adds the actions row between them.
- **`py.transcript` — the Captions card.** Category `results`; it arrives only through a result edge. Its data is what the transcription produced and nothing of the source's media: `name` (the video's display name followed by " · captions"), `sourceNodeId` (the video it came from — the video stays its own card), `transcriberId`, `language`, `languageProb`, `durationSec`, `model`, `device`, `vocalsSeparated`, `words[]` (`{ text, start, end, prob? }` — the exact moment each word was spoken), `segments[]` (the subtitle cues the executor built from the words with `cuesFromWords`), `srtPath?` (the captions `.srt` the run wrote, when it could), `wordsSrtPath?` (the word-by-word `.words.srt` beside it) and `transcribedAt`. Its output port is `transcript`, so it feeds another transcriber-shaped consumer, never the Studio pool or the Library (`mediaTypeOf` answers nothing for it). The box is a fixed 320 × 200 (`CAPTIONS_BOX`): the bar header (the `ClosedCaptioning` icon, the name, ONE chip from `py.transcriptChips` — "EN · 812 words · vocals"), no status pill, no media layer, no badges. The bodies read the card through one pure function, `captionsView(data)` (the cues: the stored `segments`, else cues built from the words now by `cuesFromWords`; the words; both file paths): `CaptionsStill` draws the first `CAPTION_PREVIEW_LINES` (three) cues as an `<ol>` — each `<li>` carries its start as `cueTime` (m:ss, h:mm:ss past an hour) in a data attribute that CSS draws — and the foot `captionsFoot`: "36 cues · clip_01.srt" (or "36 cues · SRT" when no file was written, "812 words" with no cues, "no words"); `CaptionsLive` shows the WHOLE list, scrollable (`nowheel`, at most 3,000 lines), with a **Cues | Words** switch in the foot (`listing`, the body's own state): the words listing gives every word on its own line with `wordTime` ("1:04.37", the hundredth of a second) — the exact moment it was spoken — and two menus, **Copy** (`py.transcriptSrt` → the clipboard) and **Save** (`py.exportSrt`, when the command exists), each a `ChoiceMenu` in the popover offering the captions SRT or the word-by-word SRT (`words: true`). The Inspector's toolbar offers Copy / Save of the captions for any card whose `data.words` is an array.

### The data types

The plugin registers two data types through `ctx.dataTypes.register` (`PY_DATA_TYPES` in `nodeTypes.ts`): `sound` (a union of `audio` and `video` — what a transcriber takes) and `transcript` (the words). The `audio` data type itself is a core type in [dataTypes.ts](../../src/canvas/dataTypes.ts), next to `image` / `video` / `media`, because an audio *asset* from the Library needs it whether or not this plugin is enabled; the core `asset` union resolves to `audio` from `data.kind`. `mediaTypeOf` in [inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) answers `"audio"` for a sound card, and `dataTypes: ["media"]` still means image | video only — so the colour grade never applies to sound and sound gets its own sections and its own preview (`AudioView`).

The rest of the sound-as-media rules — how the pool lists sound, how the Library scans audio files, how `MediaView` hands sound to `AudioView`, how a sequence puts an audio card on its audio track — belong to [chapter 9](09-the-media-pipeline.md) (the media plane); this chapter states only what the Audio card must satisfy to count as sound: `kind: "audio"` and usable mirrored bytes.

### The automatic Audio card, and why its edges survive a reload

`activate` listens to `canvas.edgeCreated`. When the new edge is a `ref` edge, its target is a `py.transcribe` card, its source is not already an Audio card, and `mediaTypeOf(source) === "video"`, the plugin dispatches `py.insertAudioNode { edgeId }`. That command deletes the video → transcriber edge and adds an Audio card midway between the two (`x` = the middle of the gap minus half the card's declared width, the video's `y`) joined by two `ref` edges on the `in` port: video → audio → transcriber. One snapshot, so Ctrl+Z removes the card and restores the direct edge. A video wired into an Audio card by hand, or an edge that already goes through an Audio card, is left alone (`REJECTED`). The `sound` union is what lets the drag land in the first place; the rewrite is what gives the user the card.

Those `in` edges must still be on `in` after the canvas is saved and opened again: the Transcribe card finds its source by an edge on `in` (`sourceVideoOf`, and the graph index's `inputConnected` that enables Run). Every load runs each stored edge through `repairTargetHandle` ([migrations.ts](../../src/storage/migrations.ts)), which decides a target handle from the target type's MANIFEST, never from a type id: a handle the type declares as an in-port (or an absent one) stays; an undeclared `in` becomes `ref` only on a type that declares `ref` and no `in` (the legacy video generator); any other undeclared handle goes back to `in` on a type that declares `in` — which heals an edge a blind `in` → `ref` rewrite damaged on the Audio card, the Transcribe card or the sequence card; an edge whose target type is not registered (its plugin switched off) is left alone and heals on the first open after the plugin is back.

### Life of a transcription

```text
 user        canvas / plugin (page)                   kernel                         Rust                  Python worker
 ────        ──────────────────────                   ──────                         ────                  ─────────────
 Run ──▶ gen.run {genId} ──▶ hasExecutor → runExecutor(node, {canvasId})
                              host.executeNode ──▶ ctx.runs.start("py.execute", lane worker:python-worker,
                                                   verb Transcribing, canvasId captured)  → run QUEUED
                                                   (a card that already has a live run → BUSY)
                 transcribeExecutor:
                 sourceVideoOf(id)   (Audio card → its video, or a video wired directly)
                 pythonUnavailableReason()  → throws NOT_AVAILABLE when the worker is not there
                 ctx.events.on("worker.statusChanged") → run.setUnresponsive (python-worker only)
                 filePathFor(video)  (an asset: its path; generated bytes: written ONCE to $APPDATA/python-models/<id>.mp4)
                 client.request("transcribe", {path, model, language, separateVocals},
                     {timeoutMs: 4 h, signal, onStarted, onProgress}) ──▶ invoke worker_task ──▶ route_kind ──▶ stdin: task
                                                                                              heavy queue: waits behind
                                                                                              another transcription
                                                                         ◀── worker://event ◀── stdout: {"type":"started"}
                 onStarted → run.started()                 → Transcribing
                                                                                              _pick_model: Parakeet, or
                                                                                              Whisper for its language
                                                                         ◀──────────────────── stdout: progress lines
                 onProgress → at most 5/s → run.progress   → "Transcribing 42%" (no store write)
                                                                         ◀──────────────────── stdout: result {words, segments}
                 writeSrtFile(video, result): clip.srt beside a disk video, else $APPDATA/python-models/<id>.srt
                 placeTranscriptOn(run.canvasId): ONE snapshot — the Captions card (+ srtPath) + a result edge
                 return { note: "812 words · en", resultNodeId, value }
                              host: settleNodeRun → lastRun {done, note, resultNodeId} → node.statusChanged {recorded}
                              → run.done()
```

Step by step ([executor.ts](../../src/plugins/python-models/executor.ts), the host in [host.ts](../../src/kernel/plugins/host.ts)):

1. **Two doors, one path.** The card's Run dispatches `gen.run { genId }`; `gen.run` sees the type has an executor (`hasExecutor`) and calls `runExecutor(node, { canvasId, commandId })`, the kernel seam the host installs. `py.transcribe { nodeId }` (an agent, a right-click chain) calls the same `runExecutor` with `rethrow: true` and returns the result's `value`. Either way the host's `executeNode` opens the run with the executor's declared options — `TRANSCRIBE_RUN = { lane: "worker:python-worker", verb: "Transcribing" }`, registered as the fourth argument of `ctx.nodeTypes.register` — kind `py.execute`, label `Python models: <nodeId>`, the canvas captured now. The run is born **queued**. A card that already has a live run refuses with `BUSY` whichever door was used.
2. **The source.** `sourceVideoOf` walks the edge on `in`: an Audio card leads to the video named by its `sourceNodeId`; a video connected directly is used as is. No source → `NOT_READY`.
3. **The worker.** When `python-worker` is not `available`, the executor throws `NOT_AVAILABLE` with the same sentence the Processes → Workers row shows (`pythonUnavailableReason()`: the supervisor's `reason`); off the desktop the sentence is "Transcription needs the desktop app — the Python worker runs there." The host settles the card's `lastRun` failed with it, and the command refuses with it. One honest sentence in three places.
4. **The settings.** The card's value, unless it is `auto`, then the plugin setting (`model`, `separateVocals` — declared in the manifest, under the plugin's id); an `auto` that survives goes to the worker, which decides by the language asked for (`_pick_model`: Parakeet, unless the language is outside `PARAKEET_LANGS` — then Whisper `large-v3` on CUDA, `large-v3-turbo` on a CPU).
5. **The heartbeat mirror.** For the whole life of the task (queued and running) the executor listens to `worker.statusChanged` through `ctx.events.on` and mirrors the verdict for `python-worker` alone onto `run.setUnresponsive` — the pill reads "Not responding" while the worker misses its heartbeats, and clears when they resume. The listener is disposed in `finally`.
6. **A file for the worker.** `filePathFor` gives the worker a path: an asset's own file is read in place; a generated clip's bytes are read from the blob store and written **once** to `<appData>/python-models/<nodeId>.<ext>` (skipped when the file exists — a re-run is free); an `ephemeral` browser file refuses `NOT_READY` ("save it first").
7. **The request.** `client.request("transcribe", …)` with a four-hour timeout, an `AbortController` wired to `run.onCancel`, `onStarted: () => run.started()` and `onProgress`. The run stays queued while the task waits in the worker's heavy queue — a transcription behind another reads "Queued · 1 ahead" — and moves to Transcribing on the worker's `started` line (a worker that never sends it is started by its first progress line, the SDK's fallback). Progress lines can arrive many times a second on a GPU, so they are coalesced to at most one `run.progress` per 200 ms, and the last one always lands. Progress never touches node data: the pill re-renders, the canvas store does not.
8. **The result.** It must contain `words[]` (`BAD_RESPONSE` otherwise). `writeSrtFile` then writes the subtitle file (`toSrt` of the words and segments): `srtPathFor` puts it beside a video that lives on disk (`clip.mp4` → `clip.srt`), else under `$APPDATA/python-models/<nodeId>.srt`; a failure (the browser build, a read-only folder) is a Terminal warning, never fatal — the card still holds the text. `placeTranscriptOn(run.canvasId, …)` places the Captions card 60 px right of the transcriber with a `resultEdge` (`kind: "result"`, not deletable), `srtPath` stamped when the file was written — one snapshot on the open canvas (`placeTranscript`), or, when the user switched to another canvas meanwhile, inside that canvas's stored document through `placeOnCanvas` (the canvas lane), so returning to it shows the captions. The executor returns `{ note: "812 words · en", resultNodeId, value }`.
9. **The outcome.** The host settles the card BEFORE the run leaves the registry: `settleNodeRun` writes `lastRun { status: "done", note, resultNodeId, runId, kind: "py.execute" }` on the captured canvas, announces `node.statusChanged { recorded: true }`, then `run.done()`. A thrown error settles `failed` with its message and code; a cancel settles `cancelled`. The card goes from its live run straight to its outcome, with no frame in between.

### Cancel, end to end

Cancel on the card (or the pill, or the Processes row) → `run.cancel { runId }` → the registry calls the run's cancel → `run.onCancel` → `ac.abort()` → the client's `cancel(taskId)` → `invoke("worker_cancel")` → the supervisor looks the task up in its `tasks` map (taskId → the worker holding it) and writes `{"type":"cancel","taskId"}` to that worker's stdin → the worker sets the task's `cancelled` flag. A task still waiting in the worker's queue is answered `CANCELLED` and never started (no `started` line); a running one raises `Cancelled` at its next `task.check()` (between transcription segments, after the model load, after separation, between decoded audio frames) → a `result` with `ok: false, code: "CANCELLED"`. The client has already rejected the promise with `CANCELLED`, the executor throws, and the host settles the card `cancelled` ("Cancelled — Run again to start over"). A task that timed out is cancelled on the worker too, so a caller who gave up never leaves the worker busy.

### Life of two transcriptions at once

Right-click two videos → **Extract audio & transcribe** (`py.transcribeVideos`). One snapshot adds two Audio cards and two Transcribe cards; then the command dispatches `py.transcribe` for each, and each becomes its own run in the lane `worker:python-worker`. Both tasks go to the worker; the heavy runner takes the first and prints `started` for it, so card A reads "Transcribing"; card B's run stays queued with one live run ahead of it, so its pill reads "Queued · 1 ahead" and its status line "Waiting for the Python worker (1 ahead)". The count is exact here, because the heavy lane runs one task at a time. When A's result arrives, the runner takes B's task and prints `started`; B moves to Transcribing. Meanwhile the Audio card of a disk video scrolls into view and asks for its waveform: that `peaks` task runs on the LIGHT lane at once, beside the transcription.

### The Python worker script

[broll_worker.py](../../src-tauri/python/worker/broll_worker.py) is one file that speaks the same wire as the Rust media worker ([worker.ts](../../src/kernel/protocol/worker.ts) is the authority for both):

```text
 worker → supervisor:  hello · heartbeat (every 500 ms, its own thread) · started (the task left the queue)
                       · progress · result (exactly once per task) · log
 supervisor → worker:  task {taskId, kind, payload} · cancel {taskId} · shutdown

 main thread      reads stdin (polled on Windows) → routes each task by kind
 heavy runner     transcribe                          one task at a time
 light runner     pyInfo · probeAudio · peaks · frameSheet · compareImages · scanVideo   one task at a time, beside the heavy one
 heartbeat thread a beat every 500 ms, whatever the runners do
```

- **Kinds** (`KINDS`, pinned to `PYTHON_WORKER_KINDS` by `tests/pythonModels.test.ts`): `pyInfo` (what this environment can do: Python version, whether `faster_whisper`, `onnx_asr` and `demucs` import (`fasterWhisper`, `onnxAsr`, `demucs`), whether ONNX Runtime can run on the GPU (`onnxCuda` — the `CUDAExecutionProvider` is available), the torch CUDA verdict and the GPU name (`cuda`), the Whisper and Parakeet models already in the HuggingFace cache (`cachedModels`), the thread cap), `probeAudio` (`{ path }` → duration / sample rate / channels), `peaks` (`{ path, buckets? }` → a clip's waveform, streamed: PyAV resamples the first audio track to mono float at 2 kHz and folds every sample into the bucket its time falls in, so the whole file is never in memory; the loudest bucket is normalised to 1), `transcribe`, and the four harness kinds (all paths absolute, schemas in `worker.ts`, called through [pythonJobs.ts](../../src/worker/pythonJobs.ts)): `frameSheet` (`{ path, out, count?, cols?, width? }` → one JPEG of `count` frames evenly spaced, the centre of each slice, tiled on a dark gray sheet with 4 px gaps; the answer lists each frame's second), `compareImages` (`{ a, b, aAtSec?, bAtSec?, out? }`, each side a picture or a video's nearest frame → `diff`, the mean absolute difference of two 64 × 64 grayscales (0 to 1), and `hamming`, the distance of two 64-bit difference hashes; `out` writes a side-by-side JPEG), `scanVideo` (`{ path, sampleFps?, … }` → the black stretches (luma under `blackLuma`), the frozen stretches (consecutive pictures nearly equal; a black picture is never also called frozen), the mean luma and whether an audio stream exists) and `seedFault` (`{ path, out, fault, atSec?, lenSec? }` → the clip re-encoded with ONE planted fault, `black`, `freeze` or `cut`, and no audio: the known-bad examples the checks are tested on). `LIGHT_KINDS` (pinned to `PYTHON_LIGHT_KINDS`) are the first three plus `frameSheet`, `compareImages` and `scanVideo`; `seedFault` re-encodes a whole clip, so it stays on the heavy lane. Every output is written to a temp file and renamed into place, the input is never overwritten (`out` equal to `path` is refused), a missing input is `NOT_FOUND`, and `src-tauri/python/worker/selftest_kinds.py` is the manual self-test (not part of `npm run check`).
- **Hello in milliseconds.** The heavy imports (`torch`, `faster_whisper`, `onnx_asr`, `onnxruntime`, `demucs`) happen *inside* a task. A missing package fails one task with an honest message ("run scripts/setup-python.mjs"), never the worker.
- **Two runner threads.** The main thread only reads stdin and puts each task on the heavy or the light queue; each runner takes one task at a time, prints `started` for it (or answers `CANCELLED` when it was cancelled while it waited), runs it and prints its `result`; the heartbeat has its own thread, so it never stops while a model loads. A second transcription waits in the heavy queue; a waveform never waits behind a transcription. `cancel` reaches a task on either lane.
- **Stdin is polled on Windows.** `_stdin_lines` calls `PeekNamedPipe` every 15 ms and `ReadFile`s only the bytes that are there. It must never be a blocking read: on Windows, while any thread sits in a blocking read of the pipe, loading a C-extension DLL in another thread blocks until that read returns — numpy's first import would wait for the next stdin line, which never comes.
- **The wire is UTF-8.** Both `stdout` and `stderr` are reconfigured to UTF-8 (`errors="backslashreplace"`), and the supervisor also sets `PYTHONIOENCODING=utf-8` and `PYTHONUNBUFFERED=1`; under a pipe Python would otherwise pick the locale code page and a note with a middle dot would become undecodable bytes.
- **The machine stays usable.** Before any heavy import the script sets `OMP_NUM_THREADS` / `MKL_NUM_THREADS` / `OPENBLAS_NUM_THREADS` / `CT2_INTRA_THREADS` to `THREADS = max(1, logical cores // 2 − 1)` and lowers its own priority (`BELOW_NORMAL_PRIORITY_CLASS` on Windows, `nice(5)` elsewhere). `torch.set_num_threads(THREADS)` and `cpu_threads=THREADS` repeat it for Demucs and Whisper.
- **Progress that never goes silent.** `_ticking(task, pct, note)` emits a progress line every 2 s while a long stage runs. During a model load the note counts the bytes already in the HuggingFace cache against the model's expected size ("downloading large-v3-turbo — 412 MB of 1.62 GB (first run only) · 37s"), so a gigabyte download is visible and the kernel's stalled rule (`STALE_AFTER_MS`, two minutes without a signal) never fires on it.
- **`transcribe` in order:** resolve `device` (`auto` → `cuda` when torch sees a GPU, else `cpu`) and `computeType` (`float16` on CUDA, `int8` on CPU); pick the model with `_pick_model(requested, cuda, language)` — a named model is taken as is; `auto` is Parakeet unless the asked language is outside `PARAKEET_LANGS` (Urdu, Hindi, Arabic, Japanese, Korean, Chinese, Turkish …), then `large-v3` on CUDA and `large-v3-turbo` on a CPU; `_arm_cuda_dlls` adds torch's `lib` folder to the DLL search path so CTranslate2 finds cuBLAS / cuDNN on Windows, and calls `onnxruntime.preload_dlls()` so ONNX Runtime finds its CUDA 13 libraries in the `nvidia-*` pip packages (nothing on the machine's PATH is needed); a Parakeet request refuses at once when `onnx_asr` is missing or the card named a language Parakeet does not know ("pick Whisper (large-v3) for it, or Auto"); a Whisper request loads its model (`_whisper_model`: a loaded model stays in `_MODEL_CACHE` between tasks — a different model / device / compute drops it); if `separateVocals` is `auto` or `on`, run Demucs `htdemucs` through `demucs.api.Separator`, take the `vocals` stem, average to mono, resample to 16 kHz (`auto` quietly transcribes the mix when Demucs is not installed; `on` fails with the install hint); otherwise decode the file's audio with PyAV (`faster_whisper.audio.decode_audio`, 16 kHz mono) — either model then reads the same 16 kHz mono audio.
- **Parakeet** (`_transcribe_parakeet`): `_parakeet_model` loads `PARAKEET_ONNX` through `onnx_asr.load_model` with `CUDAExecutionProvider` first and the CPU when the GPU refuses (the same `_MODEL_CACHE` keeps it between tasks, with the Silero VAD beside it), `intra_op_num_threads` capped at `THREADS`; the recognizer is `with_vad(…)` (pieces of at most 25 s, cut at silences of 300 ms, 120 ms of padding so the first consonant survives) `.with_timestamps()`; every piece becomes a segment, and its SentencePiece tokens become words in `_words_from_tokens` (a token with a leading space starts a word; a word ends where the next word starts — the segment's end for the last one — and never later than 2 s after it began); progress is 35 + 60 × (piece end ÷ duration) with the running word count. The first run downloads about 2.5 GB (`PARAKEET_BYTES`; the progress note shows the bytes).
- **Whisper**: `model.transcribe(audio, language, word_timestamps=True, vad_filter=False, beam_size=5, condition_on_previous_text=True)`; every segment appends its words with their probabilities and reports the same progress.
- **Result:** `{ language, languageProb?, durationSec, model, device, computeType?, vocalsSeparated, words: [{text, start, end, prob?}], segments: [{start, end, text}] }` (Parakeet gives no `languageProb` / `computeType` / `prob`; its `language` is the one asked for, or `auto`). Errors are `UNKNOWN_KIND`, `CANCELLED`, `NOT_FOUND` (no such file) or `PY_ERROR` with the last 4000 characters of the traceback as `detail`.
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

The supervisor runs one supervise loop per `WorkerSpec` (the media worker and the Python worker), routes every `worker_task` by the kinds each worker declared in its `hello` (`route_kind`), remembers which worker holds which task for `worker_cancel`, forwards `progress`, `log` and `started` lines to the page, watches the heartbeat (three missed = `unresponsive`, a flag that clears when beats resume), keeps a 40-line stderr tail, restarts a crashed worker with a 0.5 s / 2 s / 8 s backoff and gives up after three strikes (`dead`); the Processes Kill button resets the strikes. Everything the page learns arrives as the Tauri events `worker://event` and `worker://metrics` (1 Hz CPU / RSS / uptime), never the kernel hub; the one hub summary is `worker.statusChanged`.

### The per-worker client

[client.ts](../../src/kernel/workers/client.ts) is a pure task client whose transport is injected ([workerBridge.ts](../../src/platform/workerBridge.ts) is the only file that touches `@tauri-apps` for workers; it validates every event against the zod schema and drops an off-protocol payload with a console warning). The client keeps a state per worker (`starting` / `available` / `unavailable` / `dead`), fed by supervisor events, and a `kind → workerId` map from the hellos:

- `available(workerId)` — is that worker ready (the Transcribe card asks for `python-worker`; unnamed, the media worker for the library's hashing).
- `workerFor(kind)` — which worker declared a kind, from the hellos seen so far.
- `request(kind, payload, { timeoutMs, onProgress, onStarted, signal })` — calls `onStarted` at most once per task (a repeated, unknown or late line is ignored; the line never settles a task) and rejects `WORKER_UNAVAILABLE` (no worker declared the kind, or that worker is not `available`), `WORKER_BUSY` (over 64 tasks in flight), `CANCELLED` (the signal aborted), `TIMEOUT` (the default is 30 s; a transcription passes four hours, a waveform five minutes), `WORKER_GONE` (that worker crashed mid-task — only *that* worker's tasks reject), or the worker's own error code. A timed-out task is cancelled on the worker too.
- `cancel(taskId)` — the `worker_cancel` invoke; true when the supervisor knew the task.

[wiring.ts](../../src/worker/wiring.ts) creates the client at boot (desktop only — in a browser `getWorkerClient()` is null and every caller falls back or refuses honestly), narrates every lifecycle event to the Terminal under the `worker` tag (and stays silent on `started` — the run already says it), emits `worker.statusChanged`, feeds the Processes Workers table ([workersStore.ts](../../src/worker/workersStore.ts)) and seeds it from `get_worker_info` so a hello that fired before the page listened is not lost.

### Waveforms of sound cards

A sound card's waveform is a `peaks` need answered by the app's one media scheduler (the `peaks` job, [peaksJob.ts](../../src/media/jobs/peaksJob.ts); [chapter 9](09-the-media-pipeline.md) has the whole pipeline). For the cards of this chapter:

- The Audio card (and an audio asset) asks with `allowInPageDecode: false`: the card itself never reads or decodes its file. The job answers from the stored `peaks:<mediaKey>` record (640 numbers, 2.5 KB) when it exists; for a disk file it asks the Python worker's `peaks` kind on the light lane (a five-minute timeout, `PEAKS_WORKER_TIMEOUT_MS`), validates the answer against `PeaksResultSchema`, resamples it to 640 buckets, stores the record and draws; otherwise the card draws a dotted line (deferred).
- Cards mount before the Python worker's hello. When `worker.statusChanged` says a worker is up, `retryDeferredPeaks` asks again for the disk files that were deferred, so the waveforms appear without anyone opening the Inspector.
- A generated clip has no file the worker could stream: its waveform is made once from the bytes in hand when it is generated ([chapter 10](10-generation.md)), or by the Inspector's `AudioView` (which may decode in the page) the first time the card is inspected. Any waveform made for one need refreshes the deferred answers of the same media (`refreshPeaksOf`), so the canvas card picks it up.

### Setting up the environment

[setup-python.mjs](../../scripts/setup-python.mjs) is the one way to make the venv:

1. Finds a Python 3.9+ (`py -3` then `python` on Windows; `python3` then `python` elsewhere) **only to create the venv** — the app itself never uses it.
2. Creates `src-tauri/python/.venv`, upgrades pip.
3. With `--cuda` (default `cu130`, the CUDA 13 wheels; `--cuda=cu126` for an older driver — Parakeet then runs on the CPU): uninstalls any `torch` / `torchaudio` first, then installs them from `download.pytorch.org/whl/<cuda>`. The uninstall matters: pip treats `2.x+cpu` and `2.x+cu130` as the same version and would keep the CPU one. ONE CUDA generation per venv: `onnxruntime-gpu` is built for CUDA 13, and `cudnn64_9.dll` ships both in `torch/lib` and in the `nvidia-cudnn` pip package — Windows loads that name once per process, so a CUDA 12 torch beside the CUDA 13 ONNX Runtime made the loader refuse the second cuDNN's helper DLLs ("Entry Point Not Found" boxes that blocked the worker).
4. Installs [requirements.txt](../../src-tauri/python/requirements.txt): `onnx-asr[hub]>=0.12` (Parakeet; `[hub]` downloads the model from Hugging Face), `faster-whisper>=1.1.0` (PyAV comes with it), `demucs>=4.0.1`, `torch>=2.2`, `torchaudio>=2.2`, `numpy>=1.26`.
5. Installs exactly ONE ONNX Runtime — the two packages cannot live in one venv, so it uninstalls both first: with `--cuda`, `onnxruntime-gpu` plus the CUDA 13 libraries it loads from pip (`nvidia-cuda-runtime nvidia-cublas nvidia-cudnn-cu13 nvidia-cufft nvidia-curand nvidia-cuda-nvrtc`); otherwise `onnxruntime` (the CPU).
6. Runs a one-line check (faster-whisper's version, whether Demucs imports, `onnx-asr`'s and `onnxruntime`'s versions with the providers ONNX Runtime offers, torch's version and `cuda available`) and prints the next step: restart the app; Processes → Workers lists `python-worker`.

The venv is **not** bundled with the app. Torch plus the model weights are gigabytes, and the right wheels depend on the machine (CPU or which CUDA); a bundle cannot choose. What ships is the script (`bundle.resources: ["python/worker/*"]` in [tauri.conf.json](../../src-tauri/tauri.conf.json)). The first run of a model downloads it into the HuggingFace cache (Parakeet ≈ 2.5 GB, large-v3 ≈ 3 GB, large-v3-turbo ≈ 1.6 GB; htdemucs ≈ 80 MB), and the card shows the download's progress.

### Where the words go next

- **The card itself** shows its first three cues and, in its foot, how many there are and the `.srt` file's name; a live card has Copy and Save there. **The `.srt` file** is written by the run (`writeSrtFile`) beside a disk video, else under `$APPDATA/python-models/`, and `data.srtPath` says where. **The Inspector toolbar** ([InspectorPanel.tsx](../../src/inspector/InspectorPanel.tsx)) offers a Transcribe button for any video card and Copy SRT / Save .srt for any card whose `data.words` is an array — by `hasCommand("py.transcribeVideos")` / `hasCommand("py.transcriptSrt")` and `commandTitle(...)`, never by naming the plugin. The same rule gives the card menu ([canvasMenus.ts](../../src/canvas/canvasMenus.ts) `audioItems`) **Extract audio** and **Extract audio & transcribe** for a video or a batch of videos (`py.extractAudio` / `py.transcribeVideos { nodeIds }` — one snapshot for the whole chain, then one run per transcriber; the worker queues them).
- **The timeline under the canvas** draws a **captions lane**. `wordsOwnerOf(card, nodes)` in [canvasSequences.ts](../../src/plugins/studio/canvasSequences.ts) answers WHICH card holds the words — the card itself when its `data.words` is a word list, else the newest card whose `sourceNodeId` is this card (by `transcribedAt`) — duck-typed on the shape `{ text, start, end }`, no plugin literal. [CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) folds that answer once per graph structure change (`useStructureDerived`, a primitive id), reads that card's words through `useNodeData`, and hands them as `captions` to [TimelineEditor.tsx](../../src/plugins/studio/timeline/TimelineEditor.tsx), which reserves `CAPTIONS_H` above the tracks. The lit word is written by hand — a binary search over `captions` driven by the transport clock while it plays, by the Inspector's clock while it plays the card, and by a store subscription that fires only on a seek or a pause — never a React render per frame. `wordAt(words, t)` is the same search with a 50 ms grace after a word.
- **SRT.** `toSrt` prefers the worker's `segments` (Whisper's own sentence breaks, or the pieces Parakeet's VAD cut); with no segments `linesFromWords` groups words into lines that break on a pause over 0.8 s, 42 characters, or 5 s of speech. `py.transcriptSrt` returns the text for an agent or the clipboard; `py.exportSrt` (UI-only) opens a save dialog and writes the file.
- **Agents** read `py.getTranscript { nodeId }` → `{ language, durationSec, words, segments }`, set `py.setParams`, start `py.transcribe`, ask `py.info` what the environment can do, and read a transcriber's state from `graph.get` (the derived `status` and `lastRun`).

### The commands (all `py.*`)

| Command | Does | Undo | Agent |
| --- | --- | --- | --- |
| `py.addNode { type, pos? }` | a Transcribe or Audio card at a position — without `pos`, at the middle of the screen, where a generator lands (the dock button; a drag drops it where released) | internal | yes |
| `py.setParams { nodeId, patch }` | a Transcribe card's `model` / `language` / `separateVocals` (zod enums — an unknown model is refused) | none | yes |
| `py.insertAudioNode { edgeId }` | video → transcriber becomes video → Audio → transcriber | internal | yes |
| `py.setAudioProps { nodeId, volume?, muted? }` | an Audio card's (or audio asset's) volume 0…2 and mute; a value of 1 / false is stored as absent | internal | yes |
| `py.extractAudio { nodeIds }` | an Audio card right of every ready video among the ids | internal | yes |
| `py.transcribeVideos { nodeIds, run? }` | Audio + Transcribe cards per video, and (default) the runs start at once | internal | yes |
| `py.transcribe { nodeId }` | run a Transcribe card through the host's `executeNode` (the same path as `gen.run`; BUSY when the card is working) | internal | yes |
| `py.getTranscript { nodeId }` | the words, segments, language of a Captions card | none | yes |
| `py.transcriptSrt { nodeId }` | the same as SubRip text | none | yes |
| `py.exportSrt { nodeId }` | save the .srt through a dialog | none | no (UI-only) |
| `py.info {}` | the worker's `pyInfo` (desktop only; `NOT_AVAILABLE` with the reason otherwise) | none | yes |

### Adding another local model

A new model is a new *kind* in the worker plus a card in this plugin — the same shape as transcription:

1. Add `kind_<name>(task)` to `HANDLERS` in `broll_worker.py` and the kind to `KINDS` (the hello declares it; routing needs nothing else) — and to `LIGHT_KINDS` when it is short and must not wait behind a transcription. Import its packages inside the handler, call `task.check()` at every cancellable point, wrap long stages in `_ticking`, and add its packages to `requirements.txt`.
2. Add the kind to `PYTHON_WORKER_KINDS` (and `PYTHON_LIGHT_KINDS`) in `worker.ts` — the protocol lists what each worker answers, and `tests/pythonModels.test.ts` pins the script to it.
3. In the plugin: a node manifest in `nodeTypes.ts` with its card (`ui.size`, `ui.header`, `ui.status` — required — ports typed with real data types), a pure still body and a live body, and an executor registered with `ctx.nodeTypes.register(manifest, components, executor, { lane: "worker:python-worker", verb })`. The executor resolves its source, gets a file path with `filePathFor`-style logic, calls `client.request(kind, …)` with a timeout, a signal, `onStarted: () => run.started()` and coalesced `run.progress`, places its result card with one snapshot on `run.canvasId`, and returns `{ note, resultNodeId, value }` — it never writes a status, progress or an outcome into node data. Add `py.*` commands for every control, a row in the plugin's `docs/index.md`, and a test through the real host in `tests/pythonModels.test.ts`.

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
| The wire has an optional `started { taskId }` line, printed when a task leaves the worker's queue; the supervisor forwards it with one match arm | a run must read Queued while its task waits behind another, and Running only when the work begins — the queue is inside the worker, so only the worker knows | moving the run to running at submit; a client rule "the first progress means started" (it would blur the wire contract) |
| The client calls `onStarted` at most once per task and ignores repeated, unknown or late lines; a worker that never sends the line still resolves its task | the line is a signal, never a settlement; the media worker does not send it, and an older Python worker is started by its first progress line in the run handle | settling or failing a task on a missing line |
| Every worker spawns BELOW NORMAL priority (`CREATE_NO_WINDOW` plus `BELOW_NORMAL_PRIORITY_CLASS` in the creation flags) and the Python worker sets the class on itself too | a model saturating every core at the app's priority freezes the UI and the laptop; the venv launcher's real interpreter inherits the class on Windows, and the self-set covers `PYTHON_WORKER_EXE` and other platforms | throttling inside the model loop; asking the user to close things |
| The maths gets HALF the logical cores minus one (`THREADS`), set in the environment before any import | OMP / MKL / CTranslate2 / torch all read it; the app keeps the other half | letting the libraries default to every core |
| Supervisor traffic rides the Tauri events `worker://event` / `worker://metrics`, never the kernel hub | the hub's `namespace.noun` rule refuses `://` on purpose — worker chatter must not mix with app events; the one summary is `worker.statusChanged` | forwarding every worker line as a hub event |
| The zod schemas in `worker.ts` are the wire's authority (`PYTHON_WORKER_KINDS`, `PYTHON_LIGHT_KINDS`, the peaks task and result schemas); the Tauri transport drops an off-protocol payload with a warning | a Rust-side shape drift must never reach the client as data; a test pins the Python script's kinds to the protocol | trusting the Rust structs |
| The client's transport is injected; `src/kernel` imports neither `@tauri-apps` nor `src/platform` | the kernel runs in Node tests and in a browser; the fakes drive the client | a Tauri import in the client |
| A crash rejects only THAT worker's STARTED tasks with `WORKER_GONE` — the ones still waiting park and go in again after the restart; a task whose worker is unknown dies with any worker | the media worker's hashing must survive a Python crash and vice versa | rejecting everything on any crash |
| A worker exits itself on stdin EOF; the app does nothing special at exit | the pipe closes when the app dies, so there are no orphans | a shutdown handshake at app exit |
| A brand-new spawn shows `starting` until the hello; the boot seed never synthesises a hello from a hollow row | a synthetic hello with zero kinds would mark the worker available and route nothing | seeding `running` from the spawn |

### Inside the worker script

| Decision | Why | What we rejected |
| --- | --- | --- |
| torch / faster-whisper / Demucs import INSIDE a task | the hello must arrive in milliseconds (three missed 500 ms beats flag the worker); a missing package fails one task with an install hint, not the worker | importing at start |
| Stdin is POLLED on Windows (`PeekNamedPipe` + `ReadFile` of the available bytes, every 15 ms) — never a blocking read | a blocking stdin read in any thread blocks C-extension DLL loads in every other thread on Windows; the first import of numpy on the task thread would wait for a line that never comes | pre-importing every heavy module at start (fragile: CTranslate2 / CUDA DLLs load later); reading stdin on the task thread |
| TWO runner threads: the heavy lane (`transcribe`) and the light lane (`LIGHT_KINDS`: `pyInfo`, `probeAudio`, `peaks`), each one task at a time; the heartbeat on its own thread; the main thread only reads | a waveform or an environment check must never wait behind a transcription that can run for hours; one task per lane keeps two models from fighting for the cores; the heartbeat never stops while a model loads | one queue for every kind; a thread per task; running tasks on the reader thread |
| A task cancelled while it waited in its queue is answered `CANCELLED` and never started (no `started` line) | the client has already rejected that task, so running it would only keep the worker busy | printing `started` and letting the handler's first check stop it |
| Pictures are JPEG files written through PyAV's `mjpeg` encoder, and a picture file is decoded like a one-frame video: no Pillow, no OpenCV, no ffmpeg program | The worker venv has PyAV and numpy only, a new pip dependency is ask-first, and PyAV already carries the codecs | adding Pillow or OpenCV |
| `peaks` streams the first audio track through PyAV, resampled to mono float at 2 kHz and folded into its buckets frame by frame, normalised so the loudest bucket is 1 | a four-hour file never sits in memory; the in-page decode is capped because it holds the whole file, the worker has no cap | decoding the whole file; asking the page to decode disk files |
| Long stages tick a progress line every 2 s; a model load reports the bytes already in the HuggingFace cache against the expected size | the kernel derives "stalled" after two minutes of silence and a 1.6 GB download is silent otherwise; the user must see that nothing is stuck | raising the kernel's threshold; a spinner |
| The default speech model is NVIDIA Parakeet-TDT v3 through `onnx-asr` on ONNX Runtime; `auto` picks it unless the asked language is outside `PARAKEET_LANGS`, then Whisper `large-v3` on CUDA and `large-v3-turbo` on a CPU (`_pick_model`) | Parakeet is far faster (177 s of speech in 7.9 s on the GPU, 22.7 s on the CPU) and gives word timestamps for 25 languages; Whisper covers the rest (Urdu, Hindi, Arabic, Japanese, Korean, Chinese, Turkish …); the decision follows the language, which the card knows, not the hardware | Whisper for everything; Parakeet only, refusing other languages |
| Whisper keeps `int8` on a CPU and `float16` on CUDA | the number formats match what each device computes fast | one format everywhere |
| The worker sets the Windows error mode at start (`_no_error_dialogs`: `SetErrorMode` with the critical-error and open-file boxes off) | a DLL whose entry point is missing made the loader pop a message box and BLOCK the unattended worker until a human clicked OK — the card said Transcribing for ever; with the mode set the load fails as an exception the task can report | letting the loader show boxes nobody sees |
| ONE cuDNN per process: `_arm_cuda_dlls` preloads ONNX Runtime's CUDA libraries from the nvidia pip packages but NOT cuDNN when `torch/lib` carries `cudnn64_9.dll` (`preload_dlls(cudnn=False)`), and the setup script installs the CUDA 13 torch so both engines share one CUDA generation | Windows loads a DLL name once; a second cuDNN build on top of torch's made its helper DLLs look up entry points that the loaded one does not have | preloading everything; a CUDA 12 torch beside a CUDA 13 ONNX Runtime |
| Exactly ONE ONNX Runtime is installed — `onnxruntime-gpu` with the CUDA 13 `nvidia-*` pip libraries under `--cuda`, else `onnxruntime` — and the setup script uninstalls both before choosing | the two packages cannot coexist in one venv (the GPU build shadows the CPU build and breaks); the pip libraries let the GPU build run with nothing on the machine's PATH | both builds side by side; a system CUDA install |
| Silero VAD cuts the audio into pieces of at most 25 s (`with_vad`, 300 ms silences, 120 ms padding) before Parakeet | the model takes short pieces; a long monologue must still be cut; padding keeps the first consonant | feeding the whole clip; fixed-length windows (they cut words) |
| `_words_from_tokens` joins SentencePiece tokens into words by their leading space; a word ends where the next starts, at most 2 s later | `onnx-asr` gives token START times only; the next word's start is the honest end, and the 2 s cap keeps a word before a long silence from spanning it | per-token words; a fixed word length |
| The Parakeet session tries `CUDAExecutionProvider` first and falls back to the CPU when it refuses; `py.info` reports `onnxCuda` | a half-working CUDA install must still transcribe; the user sees which device the run used | failing the task on a CUDA error |
| The loaded model — Whisper or Parakeet with its VAD — is cached between tasks (`_MODEL_CACHE`) and dropped when the request differs | a reload costs seconds and gigabytes of reads; a batch of videos reuses it | reloading per task; caching several models |
| `vad_filter=False`, `beam_size=5`, `condition_on_previous_text=True`, `word_timestamps=True` | silence detection would cut sung lines; the words are the product | the library defaults |
| Demucs separates the vocals BEFORE Whisper when `separateVocals` is `auto` (and Demucs imports) or `on`; the mono vocal stem is resampled to 16 kHz | lyrics transcribe far better without the instruments; `auto` degrades quietly to the mix when Demucs is absent, `on` fails with the hint | always separating (slow for speech); never separating |
| The video's audio is decoded in-process by PyAV (`decode_audio`, 16 kHz mono) | no ffmpeg program on the machine is needed; a video container is fine | requiring ffmpeg on PATH; a WAV written by the page |
| `_arm_cuda_dlls` puts torch's `lib` folder on the DLL search path and calls `onnxruntime.preload_dlls()` before a model loads | CTranslate2 loads cuBLAS / cuDNN itself, and on Windows those DLLs ship inside the CUDA torch wheel; ONNX Runtime wants its own CUDA generation's libraries, which `preload_dlls` finds in the `nvidia-*` pip packages | a separate CUDA install |
| stdout / stderr reconfigured to UTF-8 and `PYTHONIOENCODING=utf-8` set by the supervisor | under a pipe on Windows Python picks the locale code page and a middle dot in a note becomes undecodable bytes | ASCII-only notes |
| Errors are `UNKNOWN_KIND` / `CANCELLED` / `NOT_FOUND` / `PY_ERROR` with the traceback tail as `detail` | the card shows one sentence; the Terminal detail holds the honest why | a bare `False` |

### The run and the card's status

| Decision | Why | What we rejected |
| --- | --- | --- |
| The executor writes NOTHING into node data: the card's live state is the run (queued until the worker's `started` line, progress through `run.progress`, the heartbeat verdict as the run's unresponsive flag) and its outcome is the host's `lastRun`; the only canvas write is the word card | a reload, an undo or a canvas switch can never leave a stale "running" on the card (invariant S), and a progress tick is not a store write — progress words in node data would be up to five document writes a second, each one re-arming the autosave; the lifecycle test checks that a progress line leaves the store's nodes and `rev` untouched | status / progress / outcome words in node data as background patches |
| `py.transcribe` reaches the host through the kernel seam `runExecutor` with `rethrow: true` and returns the result's `value` — the same path as the card's Run (`gen.run`) | ONE path: BUSY refuses a second run on the card whichever door started it, the outcome is settled once, and an agent's transcription reads like the card's in Processes and History (kind `py.execute`, label `Python models: <nodeId>`) | a second `ctx.runs.start` path inside the command; a new `ctx.nodes.execute` SDK door |
| The run's lane (`worker:python-worker`) and verb ("Transcribing") ride the executor's registration (`TRANSCRIBE_RUN`, the fourth argument of `ctx.nodeTypes.register`), and the host passes them when it opens the run | the lane must be set when the run is created, because "N ahead" is derived from it; the host is the only place an executor's run is opened | a property on the executor function; a manifest field (it would widen the node-type schema); setting the lane after creation |
| "Queued · N ahead" is exact in the Python lane | the heavy lane runs one task at a time, so every earlier live run in the lane is really ahead | a position the worker reports |
| The executor listens to `worker.statusChanged` for the WHOLE task (queued and running), filtered to `python-worker`, and mirrors it onto `run.setUnresponsive`; the listener is disposed in `finally` | a queued task waits on the same stuck worker; the media worker's verdict is not this run's | listening only while running; taking every worker's verdict |
| A missing worker is a thrown `NOT_AVAILABLE` with the Processes row's sentence; the host settles the card failed with it | the card, the command and the Processes row say the same reason; the executor never writes a failure word | patching a failed word into the card before throwing |
| The host settles the card BEFORE the run leaves the registry, and the word card lands on the canvas the run STARTED on (`placeTranscriptOn`: the open canvas, else that canvas's stored document through `placeOnCanvas`) | the card goes from live straight to its outcome; a transcription that ends after a canvas switch must not be lost or land on the wrong canvas | finishing the run first; failing with "the transcriber left the canvas"; placing on whatever canvas is open |
| Progress is coalesced to at most five `run.progress` calls a second (the last one always lands); the registry notifies the card only when the rounded percent or the note changed | a GPU reports many segments a second; one pill re-renders at most five times a second and nothing else does | forwarding every line |
| The Transcribe card's pill always shows (`ui.status.pill: "always"`, verb "Transcribing"); Run and Cancel follow `status.live` and `status.cancellable` from the run registry | a tool card's state is its main information; the buttons must agree with the pill | a status box of the card's own; reading a word from node data |
| The status line under the rows derives from the same run view (`transcribeStatusLine`) | one view, so the pill, the line and the buttons never disagree | a second status source |
| The Transcribe card declares no orphan rule: after a reload with no run and no `lastRun` it reads Idle | an empty transcriber that never finished has nothing to show and can simply run again; only a card born FOR a run (a generated result) is "interrupted" when empty | Interrupted on every idle transcriber |
| The fields are locked while the card has a live run | the worker already has the parameters; changing them mid-run would lie about the result | live changes |
| `py.setParams` is `undo: "none"` | the three settings are settings, like a generator's settings bar | an undo step per pick |

### The cards on the node shell

| Decision | Why | What we rejected |
| --- | --- | --- |
| The three cards are fixed boxes: the Audio card 300 × 150, the Transcribe card 320 × 156, the Captions card 320 × 200 (`CAPTIONS_BOX`) | nothing on screen moves when a canvas opens; a captions card holds three subtitle lines and a foot whatever the clip's ratio; the two text cards share a width | a box that follows the video's ratio; a bucket table |
| Every creator goes through `createNode`; the boxes live in the manifests only | one writer of a card's geometry (invariant G) | a size table in the plugin's commands |
| The subtitle cues are built from the WORDS by `cuesFromWords` (a new cue after a sentence end, a pause over 0.8 s, past 42 characters or 5 s of speech), in the executor at settle (`withCues`), for every model | Parakeet's pieces are the voice detector's 25 s cuts — one wall of text per cue, unreadable as captions; the words carry the true timing, so the cues derive from them and every model's captions read the same | The worker's segments as cues; a cue rule per model |
| The run also writes the word-by-word file `clip.words.srt` (one cue per word, its start and end — `toSrt({ words: true })`), recorded as `wordsSrtPath`; the Captions card lists the words with their moment and its Copy / Save menus offer either file | The owner's goal is the exact moment each word was spoken; a reader of the folder should find it without opening the app | Only the captions file; a JSON of the words |
| The Captions card is a RESULT, not a video: it carries the words, the cues and the file path, no mirrored media, no media layer, no hover clip, out port `transcript`; the source video stays its own card | the transcription's product is the subtitle file, and a second video card for the same bytes confused the pool, the Library and the user; a card that shows text needs no decoder | a video card that also carries words (mirrored media, a word strip under the picture) |
| The card shows the first three cues as `<li>`s whose start time is a data attribute drawn by CSS, and ONE foot line (`captionsFoot`) | a subtitle list is what the user recognises; the still body stays at seven elements inside the budget | a canvas bitmap of every word; a span per word |
| The run writes the `.srt` file itself: beside a disk video (`srtPathFor`: `clip.mp4` → `clip.srt`), else under `$APPDATA/python-models/`; a failure is logged, never fatal, and the card still holds the text | the file next to the video is what an editor picks up; a stored clip has no folder of its own; the browser build cannot write files | writing only through the save dialog; failing the run when the file cannot be written |
| The Captions card's language, word count and vocals are ONE chip (`py.transcriptChips`) | one element in the header keeps the still card inside its budget; one phrase reads at a glance | three chips |
| Copy and Save sit in the live card's foot, and the Inspector toolbar offers Copy SRT / Save .srt | the shell has no header-actions slot; the Inspector is where the full set of actions lives | a header action; a Words section listing every word in the Inspector |
| The Audio card's waveform is the shell's `CardWave` (`ui.media.wave`), a stored waveform with `allowInPageDecode: false`; its lit part follows `clocks.inspector` | a card on screen never reads or decodes its file; one waveform drawer for every sound card | a per-card decode of the file; a playhead subscription per card |
| `ui.media.sourceFallback`: an Audio card with no bytes of its own draws its source video's through `facts.source` | an Audio card made before the mirroring keeps its waveform; the graph index already resolves `sourceNodeId` | a migration copying bytes into old cards; a scan of the canvas per card |
| On the shell a sound card draws no AUDIO corner mark (`CardWave`'s mark is off) | the header names the card, and it saves three elements per sound card | keeping the mark and hiding it with CSS |
| The Transcribe card's still and live bodies share one metric (26 px rows, the label a `data-label` drawn by CSS, the box a pseudo-element); the live field is a button over the same box | a still ↔ live swap moves no letter, and the still body stays at six elements | separate still rows with their own look |
| The three fields are buttons that open the shell's popover with a `ChoiceMenu` (the one list-of-choices menu, shared with a generator's aspect / duration menus) — never a native `<select>` inside a card | the browser's own popup draws outside the app's theme (grey rows, its own font) and is clipped by the card's box; the popover closes on a pan, a zoom, a drag or an outside press like every card menu | a styled `<select>`; a menu inside the box |
| `py.addNode` without a position lands at the middle of the screen | the dock's click must put the card where the user looks, as `canvas.addGenerator` does; a card at the graph's far left was lost | a fixed position; the top-left of the view |
| The body files are named after the bodies (`AudioStill` / `AudioLive`, `TranscribeStill` / `TranscribeLive`, `CaptionsStill` / `CaptionsLive`) | the still-file rule (`*Still.tsx`) and the grep gates key on them | one component per card |
| The chips functions (`py.audioChips`, `py.transcriptChips`) register in `activate()` before the node types and are unregistered by the returned disposer | `registerNodeType` refuses a manifest that names an unregistered chips function; disabling the plugin must take them away | a context door for chips (not needed for one bundled plugin) |
| An empty generator-category card whose output is neither image nor video is named after its type ("Transcribe") | `displayName` would otherwise say "Untitled image generator" on a transcriber | a type-id special case |

### Edges and loading

| Decision | Why | What we rejected |
| --- | --- | --- |
| A stored edge's target handle is decided by the target type's MANIFEST on every load (`repairTargetHandle`): a declared in-port stays; an undeclared `in` becomes `ref` only on a type that declares `ref` and no `in`; any other undeclared handle goes back to `in` on a type that declares `in`; an unregistered target type is left alone | a blind `in` → `ref` rule (meant for the legacy video generator) puts the Audio card's, the transcriber's and the sequence card's edges on a port that does not exist, and the Transcribe card then finds no source after a reload; deciding by the manifest names no plugin type in core (I15) and covers every future card | a whitelist of `py.audio` / `py.transcribe` / `seq.sequence` in core; a rule keyed on the edge kind |
| The repair runs unconditionally and idempotently on every load (`SCHEMA_VERSION` records it) | a target type may not be registered at load (its plugin switched off); its edge is left alone and heals on the first open after the plugin is back — a one-shot, version-gated rewrite would freeze the damage | a version-gated rewrite |
| `migrateDoc` asks the node-type registry, so it gives a full answer only after the plugins activate; a caller that runs earlier gets "leave unknown types alone" | the app activates plugins before any canvas opens; the safe answer heals on the next load | a type table inside the migration |

### Sound as media and waveforms

| Decision | Why | What we rejected |
| --- | --- | --- |
| The transcriber's input is the UNION `sound` = audio \| video, and the plugin REPLACES a video edge with video → Audio card → transcriber on `canvas.edgeCreated` | attaching a video must create the audio node automatically: the union lets the drag land, the rewrite gives the card; one undo step | refusing videos; a hidden audio node |
| The Audio card MIRRORS its video's bytes (`mirrorMedia`) with `kind: "audio"` and no status word; it is ready exactly when the mirrored bytes are (`isReadyAudio`); nothing is extracted on the page | no second copy of the media (I16); one predicate lets the pool, the Library and the sequences take it without naming the plugin; an Audio card whose video has no bytes yet is honestly not ready | a real audio extraction through the worker (bytes copied); a WAV written by the webview; a WebAudio decode of the whole video; a constant "ready" word |
| The `audio` data type is a core type; the plugin registers only `sound` and `transcript` | an audio asset from the Library needs `audio` whether or not this plugin is enabled; the `asset` union resolves to it from `data.kind` | registering `audio` from the plugin |
| `mediaTypeOf` answers `audio`; `dataTypes: ["media"]` still means image \| video | the colour grade must never apply to sound; sound gets its own section (Audio) and its own preview (`AudioView`) | a separate "sound" registry |
| The Captions card is NOT media: `mirrorMedia` serves the Audio card only, and a captions card carries no handle | the words are not a second copy of the video; the pool, the Library and the Inspector's player see one video, not two | mirroring the video into the result card |
| A sound card on the canvas never decodes its file: its waveform is the stored `peaks:` record, else the Python worker's `peaks` kind for a disk file, else a dotted line until the Inspector makes it | a canvas of sound cards must not read gigabytes when it opens; a waveform is made once and kept (2.5 KB) | decoding every card's file at mount; a per-URL memory cache |
| Deferred disk-file waveforms are asked again when a worker reports it is up (`retryDeferredPeaks`) | cards mount before the Python worker's hello; without the retry a card would stay dotted until inspected | polling; asking the worker at mount whatever its state |
| A generated clip is written ONCE to `<appData>/python-models/<nodeId>.<ext>` for the worker; an asset's file is read in place; an ephemeral file refuses `NOT_READY` | the worker needs a path and the store's bytes have none; writing once keeps re-runs free; a browser-session file has no bytes on disk | streaming bytes over stdin |
| `placeTranscript` takes ONE snapshot for the card and its result edge | one user action (Run) = one undo step; the result edge is not deletable, so the provenance stays | a snapshot per mutation |
| `py.setAudioProps` stores 1 / false as absent and snapshots only when a value changes | a default is not data; a no-op commit must not add an undo step | writing every value |
| The Audio section shows In / Out read-only; the trim is written by the timeline under the canvas when the clip's edges move | In / Out live on the timeline, not in a slider | trim sliders in the Inspector |
| Sliders keep their live value in `useLiveEdit` and commit ONE command on release (`speed.set`, `py.setAudioProps`) | one drag = one snapshot (I19); the AudioView follows the live value without a store write | a store write per pointer move |

### The words

| Decision | Why | What we rejected |
| --- | --- | --- |
| The Studio reads words duck-typed (`data.words` + `sourceNodeId`; `wordsOwnerOf` picks the newest by `transcribedAt`) and never names the plugin | a plugin literal in another plugin couples them; a transcript from any future source with the same shape works | importing python-models from the Studio |
| The strip's captions owner is folded once per structure change as a primitive id, and the words are read through that one card's data | no component may select over the whole graph (a drag replaces the nodes array every frame) | a selector over `s.nodes` returning the word array |
| The captions lane lights its word by hand from the play clocks and a store subscription that fires only on a seek or a pause, with a binary search | nothing subscribes React to the playhead per frame (the playback rule) | a rendered `active` index |
| The Inspector toolbar and the card menu offer the plugin's commands by `hasCommand` / `commandTitle` only | core names no plugin (the provider-isolation stance); a disabled plugin makes the buttons vanish | type checks or imports in the Inspector |
| `py.transcribeVideos` builds the whole chain in ONE snapshot and starts one run per transcriber; the worker queues them | one right-click = one undo step; the heavy lane keeps the machine usable | parallel tasks on the worker |
| SRT prefers the worker's segments; `linesFromWords` (0.8 s pause, 42 characters, 5 s) is the fallback | the model's own breaks (Whisper's sentences, Parakeet's VAD pieces) read better than any heuristic; a words-only result still exports | always re-lining |
| `py.exportSrt` is UI-only; an agent reads `py.transcriptSrt` | writing a file needs a path the user picks (the fs scope) | an agent-visible export to a fixed folder |
| Off the desktop, or without the worker, the command refuses `NOT_AVAILABLE` with the Processes row's own sentence and the card's `lastRun` shows it | one honest sentence in three places (row, card, error) — never "something went wrong" | a silent no-op; a browser-side model |
| Everything registers in `activate(ctx)` through the context (the chips functions through its disposer) and nothing at module evaluation | disabling the plugin must remove the data types, node types, executor, commands, section, chips and listener; the host removes them on deactivate | module-level registrations |
| The plugin's settings (`model` — "Speech model", with `parakeet` among its values — and `separateVocals`) are the defaults for a card whose own value is `auto`; a card's own non-`auto` value wins | a card carries its own parameters so a recipe replays the same way | a global-only model choice |
| Another local model is a worker kind + a card in this plugin | one shape for every local model | a plugin per model |

## Rules that must hold

- **I1 / corner case C1** — browser mode keeps working: `getWorkerClient()` is null there, `py.transcribe` and `py.info` refuse `NOT_AVAILABLE` with a sentence, nothing crashes. `tests/pythonModels.test.ts` runs the refusal.
- **Invariant S** — no python card carries a status word, a progress or an outcome in its data: the Transcribe card's live state is `runRegistry.activeForNode(id)`, its outcome `lastRun`, written by the host's settle on the canvas captured when the run started. `tests/nodeStatus.lifecycle.test.ts` drives a fake worker through queued → started → progress → result with undo, a reload and a canvas switch, and checks for every node that `live === (activeForNode !== undefined)` and that no `RETIRED_NODE_KEYS` remain.
- **Invariant G** — the three boxes come from the manifests through `createNode`; no plugin file writes a width.
- **I11 / I16 / corner case C24** — the Audio card is a reference: `mirrorMedia` copies fields, never bytes; the Captions card carries no media at all. The clip written under `<appData>/python-models/` is for the worker to open, never for display; it is written once; the `.srt` beside it (or beside the video) is the run's product. A sound card on the canvas never reads its file for a waveform.
- **I9 / I17** — no python card holds a decoder: the Audio card draws a canvas, the Captions card draws text.
- **I18** — every control on the three cards and in the Audio section dispatches a schema'd command (`py.*`, `speed.set`, `gen.run`, `run.cancel`).
- **I19** — a slider drag lives in `useLiveEdit` and commits once.
- **I5 / corner case C5** — Run, insertAudioNode, placeTranscript and setAudioProps snapshot exactly once; the settle never snapshots; undo keeps the transcriber's current `lastRun`.
- **I13** — the transcription is a kernel run opened by the host; logs go through `ctx.log`; the run row is the audit.
- **Corner case C23** — the page never names an interpreter, a script or an argument; Rust discovers the venv; `PYTHON_WORKER_EXE` is the only override and it is an environment variable of the app process, not a setting.
- **Corner case C29** — a throwing executor is contained by the host: the run fails, the card's `lastRun` says why, the app stays up.
- **Corner case C22** — the plugin's tests run in Node through the real plugin host with a fake worker; the pure helpers (`wordIndexAt`, `toSrt`, `linesFromWords`, `mirrorMedia`, `transcribeStatusLine`, `captionsView`, `cueTime`, `captionsFoot`) have no DOM.
- **Corner case C14** — an `ephemeral` handle refuses transcription with `NOT_READY` ("save it first") rather than a dead path on the worker.
- The wire's authority is `worker.ts`; `PYTHON_WORKER_KINDS` and `PYTHON_LIGHT_KINDS` name what the Python worker answers and where; the Rust supervisor and the Python script mirror the shapes.
- The Windows stdin reader stays a poll. Any future Python worker keeps `_stdin_lines`.
- A stored edge's target handle is decided by the target's manifest on every load; never rewrite a handle by its name or a type id.
- No other plugin imports `python-models`; the Studio reads words by shape.

## Where it lives

| File or folder | What is in it |
| --- | --- |
| [src/plugins/python-models/manifest.ts](../../src/plugins/python-models/manifest.ts) | the plugin manifest: id `python-models`, namespace `py`, the eleven command names (`PY_COMMAND_NAMES`), the two settings, the Audio inspector section, the docs entry |
| [src/plugins/python-models/index.ts](../../src/plugins/python-models/index.ts) | `activate(ctx)`: data types, the chips functions, node types + bodies + the executor and its run options, commands, the Audio section, the `canvas.edgeCreated` listener |
| [src/plugins/python-models/nodeTypes.ts](../../src/plugins/python-models/nodeTypes.ts) | `PY_DATA_TYPES` (`sound`, `transcript`), the three node manifests with their cards (sizes, headers, status, media), ports, defaults, agent hints, the dock entry; `WHISPER_MODELS` (with `parakeet`) / `LANGUAGES` / `VOCALS`, `CAPTIONS_BOX` |
| [src/plugins/python-models/chips.ts](../../src/plugins/python-models/chips.ts) | the header chips functions `py.audioChips` and `py.transcriptChips` |
| [src/plugins/python-models/commands.ts](../../src/plugins/python-models/commands.ts) | the `py.*` commands, `audioCardData`, the right-click chain builder |
| [src/plugins/python-models/executor.ts](../../src/plugins/python-models/executor.ts) | `transcribeExecutor`, `TRANSCRIBE_RUN`: `sourceVideoOf`, `filePathFor`, `pythonUnavailableReason`, the worker request with `onStarted`, coalesced progress, the heartbeat mirror and cancel, `srtPathFor` / `writeSrtFile`, `placeTranscript` / `placeTranscriptOn` |
| [src/plugins/python-models/transcript.ts](../../src/plugins/python-models/transcript.ts) | the result shapes, `wordIndexAt`, `fmtSrtTime`, `linesFromWords`, `toSrt`, `MIRRORED_FIELDS` / `mirrorMedia` (the Audio card's) |
| [src/plugins/python-models/nodes/AudioStill.tsx](../../src/plugins/python-models/nodes/AudioStill.tsx), [AudioLive.tsx](../../src/plugins/python-models/nodes/AudioLive.tsx) | the Audio card's footer (where the sound came from), still and live |
| [src/plugins/python-models/nodes/TranscribeStill.tsx](../../src/plugins/python-models/nodes/TranscribeStill.tsx), [TranscribeLive.tsx](../../src/plugins/python-models/nodes/TranscribeLive.tsx) | the Transcribe card's rows (the labels `MODEL_LABEL` / `LANGUAGE_LABEL` / `VOCAL_LABEL`), status line (`transcribeStatusLine`), the `ChoiceMenu` fields and Run / Cancel |
| [src/plugins/python-models/nodes/CaptionsStill.tsx](../../src/plugins/python-models/nodes/CaptionsStill.tsx), [CaptionsLive.tsx](../../src/plugins/python-models/nodes/CaptionsLive.tsx) | the Captions card: `captionsView`, `cueTime`, `captionsFoot`, `CAPTION_PREVIEW_LINES`, the cue list; Copy / Save on the live card |
| [src/canvas/shell/ChoiceMenu.tsx](../../src/canvas/shell/ChoiceMenu.tsx) | the shell's one list-of-choices popover menu |
| [src/plugins/python-models/AudioSection.tsx](../../src/plugins/python-models/AudioSection.tsx) | the Inspector's Adjust › Audio section (In / Out, Speed, Volume, Mute) |
| [src/plugins/python-models/docs/index.md](../../src/plugins/python-models/docs/index.md) | the plugin's Docs Hub page (Agent-Skills format; mirrored into `.claude/skills/`) |
| [src-tauri/python/worker/broll_worker.py](../../src-tauri/python/worker/broll_worker.py) | the Python worker: the wire, the stdin poller, the two runner threads, `_ticking`, the four kinds; `_pick_model`, `_parakeet_model`, `_words_from_tokens`, `_transcribe_parakeet`, `_whisper_model`, `_arm_cuda_dlls`, `PARAKEET_LANGS` |
| [src-tauri/python/requirements.txt](../../src-tauri/python/requirements.txt) | onnx-asr, faster-whisper, demucs, torch, torchaudio, numpy (the ONNX Runtime is the setup script's choice) |
| [scripts/setup-python.mjs](../../scripts/setup-python.mjs) | makes `src-tauri/python/.venv` (`--cuda`: the CUDA torch, `onnxruntime-gpu` and the `nvidia-*` libraries; else the CPU torch and `onnxruntime`) |
| [src-tauri/src/supervisor.rs](../../src-tauri/src/supervisor.rs) | `WorkerSpec`, `python_worker_spec`, `python_roots`, `find_python_exe`, `route_kind`, the supervise loop, `worker_task` / `worker_cancel` / `worker_kill` / `get_worker_info` |
| [src-tauri/tauri.conf.json](../../src-tauri/tauri.conf.json) | `bundle.resources: ["python/worker/*"]` |
| [src/kernel/protocol/worker.ts](../../src/kernel/protocol/worker.ts) | the wire schemas (with `WorkerStartedSchema`), `PYTHON_WORKER_KINDS`, `PYTHON_LIGHT_KINDS`, `PYTHON_WORKER_ID`, the peaks schemas, the supervisor event union |
| [src/kernel/workers/client.ts](../../src/kernel/workers/client.ts) | the per-worker task client: `available`, `workerFor`, `request` (`onStarted`, `onProgress`), `cancel` |
| [src/platform/workerBridge.ts](../../src/platform/workerBridge.ts) | the Tauri transport (`worker://event`, `worker_task`, `worker_cancel`, `get_worker_info`, `worker_kill`) |
| [src/worker/wiring.ts](../../src/worker/wiring.ts) | boots the client, narrates to the Terminal, emits `worker.statusChanged`, seeds the table |
| [src/worker/workersStore.ts](../../src/worker/workersStore.ts) | the Processes Workers table (one row per worker, the honest `reason`) |
| [src/commands/defs/worker.ts](../../src/commands/defs/worker.ts) | `worker.kill` |
| [src/plugins/processes/ProcessesView.tsx](../../src/plugins/processes/ProcessesView.tsx) | the Workers section (state, pid, CPU, RSS, restarts, Kill) and the run rows ("Queued · 1 ahead") |
| [src/kernel/plugins/host.ts](../../src/kernel/plugins/host.ts), [src/kernel/registry/executors.ts](../../src/kernel/registry/executors.ts) | `executeNode` (the run, BUSY, the settle before `done`); `registerExecutor` with its run options, `runExecutor`, `hasExecutor` |
| [src/kernel/runs/nodeOutcome.ts](../../src/kernel/runs/nodeOutcome.ts), [src/state/nodeOutcomeSink.ts](../../src/state/nodeOutcomeSink.ts) | the one terminal writer (`settleNodeRun`); `placeOnCanvas` |
| [src/canvas/dataTypes.ts](../../src/canvas/dataTypes.ts) | the core `audio` data type and the `asset` union |
| [src/kernel/media/pool.ts](../../src/kernel/media/pool.ts) | `isMediaReady`, `isReadyAudio`, `handleOf`, the pool's `meta.kind` |
| [src/kernel/registry/inspectorSections.ts](../../src/kernel/registry/inspectorSections.ts) | `mediaTypeOf` (answers `audio`), `sectionApplies` (`media` excludes sound) |
| [src/storage/migrations.ts](../../src/storage/migrations.ts) | `repairTargetHandle`, run on every load |
| [src/media/card/CardWave.tsx](../../src/media/card/CardWave.tsx), [src/media/jobs/peaksJob.ts](../../src/media/jobs/peaksJob.ts) | the card waveform; the `peaks` job (`retryDeferredPeaks`, `refreshPeaksOf`, `PEAKS_WORKER_TIMEOUT_MS`) |
| [src/media/AudioView.tsx](../../src/media/AudioView.tsx) | the Inspector's sound preview; `drawWave` |
| [src/kernel/media/playClock.ts](../../src/kernel/media/playClock.ts), [src/media/useClock.ts](../../src/media/useClock.ts) | the play clocks (`clocks.hover`, `clocks.inspector`) and `useClockDom` |
| [src/inspector/InspectorPanel.tsx](../../src/inspector/InspectorPanel.tsx) | the toolbar's Transcribe / Copy SRT / Save .srt buttons by `hasCommand` |
| [src/canvas/canvasMenus.ts](../../src/canvas/canvasMenus.ts) | `audioItems`: the right-click Extract audio / Extract audio & transcribe rows |
| [src/plugins/studio/canvasSequences.ts](../../src/plugins/studio/canvasSequences.ts) | `wordsOwnerOf`, `wordsFor`, `wordAt` (duck-typed) |
| [src/plugins/studio/CanvasTimelinePanel.tsx](../../src/plugins/studio/CanvasTimelinePanel.tsx) | folds the captions owner for the strip under the canvas |
| [src/plugins/studio/timeline/TimelineEditor.tsx](../../src/plugins/studio/timeline/TimelineEditor.tsx) | the captions lane and its lit word |
| [tests/pythonModels.test.ts](../../tests/pythonModels.test.ts) | activation through the real host, the automatic Audio card, placement, the helpers, the off-desktop refusal, the script's kinds pinned to the protocol |
| [tests/pythonTranscribeQueue.test.ts](../../tests/pythonTranscribeQueue.test.ts), [tests/nodeStatus.lifecycle.test.ts](../../tests/nodeStatus.lifecycle.test.ts) | Queued behind a busy worker, Running only after `started`; the full lifecycle with undo, reload, canvas switch, cancel, BUSY from both doors, the unresponsive flag |
| [tests/nodeStandard.sizes.py.test.ts](../../tests/nodeStandard.sizes.py.test.ts) | the three cards' boxes, the bodies, the still budgets |
| [tests/migrations.test.ts](../../tests/migrations.test.ts), [tests/nodeStandard.characterization.test.ts](../../tests/nodeStandard.characterization.test.ts) | `repairTargetHandle`: neutral test types, the real-type fixture (loaded = stored), the heal of a damaged save |
| [tests/audioMedia.test.ts](../../tests/audioMedia.test.ts), [tests/media.peaks.test.ts](../../tests/media.peaks.test.ts) | sound as media (the pool, `mediaTypeOf`, the Library's audio extensions, the audio track); the peaks job and the no-decode-on-the-card grep |
| [tests/workerClient.test.ts](../../tests/workerClient.test.ts), [tests/workerWiring.test.ts](../../tests/workerWiring.test.ts) | the client's state machine (`onStarted` included) and the boot wiring |
| [docs/handbook/workers.md](../../docs/handbook/workers.md) | the handbook page on workers (the media worker, the table, the Python worker) |

## Things that trip people up

- **Importing torch at the top of `broll_worker.py`.** The hello then takes seconds, the supervisor flags the worker unresponsive, and a missing package kills the worker instead of one task. Import inside the handler.
- **Replacing `_stdin_lines` with `for line in sys.stdin`.** On Windows the next task hangs at its first C-extension import. Keep the poll.
- **Putting a new short kind on the heavy lane.** It then waits behind a transcription that can run for hours. A short kind goes in `LIGHT_KINDS` and `PYTHON_LIGHT_KINDS`.
- **Pointing the app at a PATH python or adding an interpreter setting.** Rust refuses by design (C23). Make the venv with the script or set `PYTHON_WORKER_EXE` in the environment the app is launched from.
- **Editing `requirements.txt` and forgetting to re-run `setup-python.mjs`.** The venv does not update itself.
- **Running `--cuda` and still seeing `device: cpu` in `py.info`.** The script's last lines say whether torch sees the GPU; check `nvidia-smi` and the driver. Without the uninstall step pip keeps the CPU torch — the script does it for you. `onnxCuda: false` with a GPU means `onnxruntime` (the CPU build) is installed instead of `onnxruntime-gpu`, or the `nvidia-*` libraries are missing — re-run the script with `--cuda`; never install both runtimes.
- **Installing `onnxruntime` next to `onnxruntime-gpu`.** The two cannot share a venv; Parakeet then fails to load on either device. The setup script uninstalls both before installing the one you asked for.
- **"Parakeet does not know 'ur'".** A card that names a language outside `PARAKEET_LANGS` must pick a Whisper model, or Auto — which routes such a language to Whisper by itself.
- **Expecting two Runs to transcribe in parallel.** The heavy lane runs one task at a time; the second card reads "Queued · 1 ahead" until the worker takes its task and prints `started`.
- **A run that seems stuck at "downloading …".** It is not: the ticker reports the cache size every 2 s; Parakeet is about 2.5 GB and large-v3 3 GB. Pick turbo for a CPU when Whisper is needed.
- **Writing a status, a progress or a note into the Transcribe card's data.** The strict grep gate fails, and the pill would not read it anyway: the live state is the run, the outcome is `lastRun`. Report through `run.progress`, finish by returning `{ note, resultNodeId }`.
- **Calling `ctx.runs.start` for a card from a command.** Go through `runExecutor` (the host's `executeNode`) so BUSY, the lane, the verb and the settle are the card's Run's.
- **A transcriber whose app closed mid-run reads Idle, not Interrupted.** No run survives a reload and nothing is written while the task works; Run again. (A saved card that still carries a status word is rewritten on load: "running" becomes an interrupted `lastRun`.)
- **The "Not responding" flag needs a fresh verdict.** The executor mirrors the verdicts that arrive during the task; a worker that was already unresponsive when the run began shows the flag on its next verdict.
- **Each transcription leaves one tiny listener closure** in the plugin's disposers (`ctx.events.on` tracks its off-function until the plugin deactivates). It is harmless — transcriptions are rare and calling off twice is fine.
- **Copying bytes into the Audio card "so it has its own audio".** It is a reference on purpose (I16); the pool, the Library and the sequences take it because of `kind: "audio"` + usable mirrored bytes, not because of copies. `mirrorMedia` copies neither `needsProbe` nor `unreadable`, so an Audio card made from a video still being read counts as ready through its path. An Audio card whose video is gone says "The video this audio came from is gone."
- **Expecting the Captions card to play, go fullscreen or join the Studio pool.** It carries no media: the words, the cues and the file path only. The source video (`data.sourceNodeId`) is the card for the timelines, the Inspector's player and the Library; the strip under the canvas finds the captions from the video through `wordsOwnerOf`.
- **Looking for the `.srt` file.** Beside the video when the video lives on disk (`clip.srt` next to `clip.mp4`); for a generated or stored clip, under the app's data folder in `python-models/`; the card's foot names the file and `data.srtPath` holds the path. No `srtPath` means the write failed (the Terminal has the warning) — Save from the card or the Inspector still works.
- **A dotted line on an Audio card.** Its waveform has not been made yet: a disk file waits for the Python worker (the light lane makes it after the hello), a generated clip's is made once the card is inspected (or when it was generated). The card never decodes its file itself.
- **Reading the words in the Studio by importing the plugin.** Use the shape: `data.words` with `sourceNodeId`, through `wordsOwnerOf`.
- **Subscribing a card or a lane to the playhead every frame.** The Audio card's lit part is written by hand from the play clocks; the captions lane likewise. A per-frame React subscription is the 2 fps timeline.
- **Rewriting an edge's target handle by its name.** The load decides it from the target's manifest (`repairTargetHandle`); a type-id rule is exactly what put the transcriber's edges on a port that does not exist.
- **Calling `client.request("transcribe")` with the default timeout.** It is 30 s; a transcription passes four hours and an `AbortSignal` so cancel reaches the worker.
- **Adding a fourth data type for a new model's output without registering it from `activate`.** A module-level registration survives a disable.
- **Testing the plugin without deactivating it in `afterEach`.** The registries are global; a failed assertion leaks the plugin into the next test.
- **A Windows console flashing per spawn in a release build.** The supervisor passes `CREATE_NO_WINDOW`; a new `WorkerSpec` must go through the same `Command` setup.

## Terms for the glossary

- **worker** — a separate OS process the app supervises and talks to over NDJSON; the media worker and the Python worker.
- **supervisor** — the Rust module that spawns, watches, restarts and routes tasks to every worker.
- **kind** — the name of a task type a worker answers; declared in its hello, used for routing.
- **hello** — a worker's first line: id, kinds, pid, version.
- **started line** — the Python worker's `{"type":"started","taskId"}`: the task left the queue; the run moves from Queued to Running on it.
- **heartbeat** — a worker's 500 ms liveness line; three missed = unresponsive (a flag, not a kill).
- **heavy lane / light lane** — the Python worker's two runner threads: `transcribe` and `seedFault` on the heavy one; `pyInfo`, `probeAudio`, `peaks`, `frameSheet`, `compareImages`, `scanVideo` on the light one beside it.
- **venv** — a private Python environment; the app's is `src-tauri/python/.venv`, made by `scripts/setup-python.mjs`.
- **Python worker** — `broll_worker.py`, run by the interpreter Rust discovers in the venv; answers `pyInfo`, `probeAudio`, `peaks`, `transcribe`, `frameSheet`, `compareImages`, `scanVideo`, `seedFault`.
- **Parakeet** — NVIDIA Parakeet-TDT 0.6B v3, the default speech model (25 languages, word timestamps), run through `onnx-asr` on ONNX Runtime.
- **onnx-asr** — the Python package that runs Parakeet and ships the Silero VAD; `onnxruntime` / `onnxruntime-gpu` is its engine, one of the two installed.
- **Silero VAD** — the voice-activity model that cuts long audio at silences into pieces of at most 25 s for Parakeet.
- **Whisper** — the speech-to-text model, run through faster-whisper with word timestamps, for the languages Parakeet does not know.
- **Demucs** — vocal separation (`htdemucs`) run before either model for songs.
- **PyAV** — the in-process audio decoder that reads a video file's sound; no ffmpeg program needed.
- **Audio card** — `py.audio`: a video's sound as a 300 × 150 card, mirroring the video's bytes with `kind: "audio"`, its stored waveform drawn by `CardWave`.
- **Transcribe card** — `py.transcribe`: the 320 × 156 model card: a status block with a determinate track, a settings bar of three pills (model / language / vocals), Run and Cancel on a live card, and a status pill that always shows — all read from its run.
- **Captions card** — `py.transcript`: the 320 × 200 result card carrying `words[]` (every word's own start and end), the cues built from them (`segments`), the language, `srtPath` and `wordsSrtPath`; the first three cues on the card, the whole list with a Cues | Words switch and Copy / Save menus on a live card; no media.
- **cue** — one subtitle (`Segment`: start, end, text); the worker's segments, or lines built from the words.
- **TRANSCRIBE_RUN** — the transcription's run options: lane `worker:python-worker`, verb "Transcribing".
- **word timestamp** — `{ text, start, end, prob }`: one spoken word and its seconds.
- **sound** — the data type union audio | video that a transcriber's input accepts.
- **mirror (media)** — copying a card's media fields so a new card references the same bytes (the Audio card).
- **`ChoiceMenu`** — the shell's one list-of-choices popover menu; the Transcribe card's fields open it.
- **repairTargetHandle** — the load-time rule that puts every stored edge on an in-port its target's manifest declares.
- **captions lane** — the row of lit words the timeline under the canvas draws for a card with a transcript.
- **SRT** — SubRip subtitle text; `py.transcriptSrt` renders it, `py.exportSrt` saves it.
- **`PYTHON_WORKER_EXE`** — the one environment-variable override for the interpreter; a file that must exist.
