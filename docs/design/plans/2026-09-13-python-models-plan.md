# Python model nodes — the transcription node (working plan, 2026-09-13)

> The user: "adding the python nodes for running the models in our canvas as described in our docs
> … a node that will extract audio and create a word by word transcription of it on my laptop … the
> best model for audio transcription that can run on my laptop … must recognise and transcribe songs
> and other such audio that comes in with music … if we attach a video node to it it will
> automatically create an audio node from it … the model node will transcribe the audio, clearly
> mark the starting point of each word and give out another video node that will have a custom
> timeline displaying when each word is spoken. Create a good layout design for these nodes and
> also the timeline."
>
> Honest note: the repository's docs never described Python nodes (the only Python in the product
> story is FlowPilot, an external HTTP service). What the docs DO bless is a language-agnostic OS
> worker under the Rust supervisor ("a Node or ffmpeg worker speaks the same NDJSON", handbook
> workers.md) — this plan builds the Python worker on that seam.

## Phases

| Phase | What | Status |
| --- | --- | --- |
| PY-1 | The worker platform grows up: the supervisor runs a TABLE of workers (media-worker + python-worker), routes tasks by the kinds each worker declared, forwards `cancel`, spawns Python (venv interpreter + the worker script) from Rust; the wire gains `cancel`; the client gains per-worker availability, progress-to-caller, per-task timeouts and cancel | BUILT 2026-09-13 |
| PY-2 | The Python worker (`src-tauri/python/worker/broll_worker.py`): NDJSON loop, heartbeat thread, one task at a time, `pyInfo` / `transcribe` (faster-whisper large-v3 with word timestamps; Demucs vocal separation when music is expected; PyAV decodes the video directly, so no ffmpeg); `requirements.txt` + `scripts/setup-python.mjs` | BUILT 2026-09-13 |
| PY-3 | The `python-models` plugin (namespace `py`): data types `audio` / `sound` (audio \| video) / `transcript`; node types `py.audio` (the extracted-audio card with its waveform), `py.transcribe` (the model node: model / language / vocals controls, Run, progress), `py.transcript` (a VIDEO card carrying the words with a word timeline under the picture, a word list in the Inspector, SRT export); a video connected to the transcriber gets an audio node inserted automatically; commands `py.insertAudioNode`, `py.transcribe`, `py.getTranscript`, `py.transcriptSrt`, `py.exportSrt` | BUILT 2026-09-13 |
| PY-4 | Docs (plugin docs, handbook workers.md + node-types.md, catalog, CHANGELOG, ch17, CLAUDE.md), tests, memory | BUILT 2026-09-13 |

## Decisions

1. **Python is spawned from Rust, never from the webview** (C23 kept). The interpreter is discovered by
   Rust: `<exe dir>/python/.venv`, the resource dir's `python/.venv`, in debug builds the repo's
   `src-tauri/python/.venv`, or `PYTHON_WORKER_EXE`; the script is `python/worker/broll_worker.py`
   from the same places (bundled as a resource). No system Python is ever picked in release.
2. **One supervisor, a table of workers.** Kinds route tasks: every worker declares its kinds in
   `hello`; `worker_task` finds the worker that answers the kind. `cancel {taskId}` joins the wire.
3. **The best local model** = faster-whisper `large-v3` (CTranslate2, int8 on CPU / float16 on CUDA)
   with `word_timestamps=true`; for music, Demucs `htdemucs` separates the vocals first (auto when
   Demucs is installed; on / off on the node). Smaller models are selectable for slow laptops.
4. **Audio extraction happens in Python** (PyAV, shipped with faster-whisper) from the video FILE:
   an asset's path directly; a generated clip's bytes are written to `$APPDATA/python-models/` first.
   The `py.audio` card is the extracted-audio node the user asked for: it references the video's
   media and draws its waveform (the app's own peaks) — no second copy of the bytes.
5. **The transcript card IS a video card**: it mirrors the source's media handle and poster (a
   reference, never a copy — I16) so the Inspector, fullscreen and the Studio pool treat it as a
   video, plus `words[]`. Its picture carries the word timeline; the Inspector lists the words.
6. **Every gesture is a command**; the run is a kernel run (`gen.run` → the node type's executor),
   cancellable (the worker gets `cancel`), with progress from the worker.
