---
name: bcv-plugin-python-models
description: Explains the Python model nodes of B-Roll Canvas — the Transcribe card (Whisper word timestamps with Demucs vocal separation for songs, run on this computer through the Python worker), the Audio card a connected video gets automatically, the Word-timeline card (a video card carrying every word's start and end, with the word strip under the picture, the Inspector's word list and SRT export), the py.* commands, and how the Python environment is set up; use when transcribing on the laptop, reading words with an agent, or adding another local model node.
---
<!-- AUTO-SYNCED from src/plugins/python-models/docs/index.md by scripts/sync-skills.mjs — edit the plugin's docs/, not this copy. -->

# Python models (`python-models`)

**In one sentence:** model nodes that run on *this* computer — the Python worker (`src-tauri/python/worker/broll_worker.py`, spawned by the Rust supervisor like the media worker) answers them, and the first model is transcription.

## Words first
- **Transcribe card** (`py.transcribe`) — the model node. Connect a video (or an Audio card), pick a model / language / vocal separation, press **Run**. It runs as a kernel run (Processes shows it, Cancel stops the worker), with the worker's progress on the card.
- **Audio card** (`py.audio`) — the sound of a video, drawn as a waveform. When you connect a video straight into a Transcribe card, the plugin inserts an Audio card between them (`py.insertAudioNode`) — the model reads the audio, the card shows you what it reads. It references the video's own bytes (no second copy).
- **Word-timeline card** (`py.transcript`) — the result: a VIDEO card (it mirrors the source's media and poster, so it plays on hover, goes fullscreen, joins the Studio pool) that carries every word's start and end. Under the picture, the **word strip**: each word a block on the time axis, the spoken one lit while the hover preview plays. The Inspector's **Words** section lists them (click a word → the preview seeks there) and offers **Copy SRT** / **Save .srt…**.
- **Whisper** — OpenAI's speech model, run through `faster-whisper` (CTranslate2) with `word_timestamps`. `large-v3` is the best; `large-v3-turbo` is much faster on a CPU; `auto` picks large-v3 on a CUDA GPU and turbo otherwise. The first run of a model downloads it (large-v3 ≈ 3 GB).
- **Demucs** — separates the vocals from the music (`htdemucs`) so a song's lyrics are transcribed without the instruments. `auto` runs it when it is installed (the best choice for songs); `off` transcribes the mix.
- **Python worker** — a Python interpreter Rust discovers in `src-tauri/python/.venv` (or `PYTHON_WORKER_EXE`), never a PATH python, never named by the webview. It decodes the video's audio itself (PyAV) — no ffmpeg on the machine.

## Set-up (once)
1. Install Python 3.10 or newer (python.org, tick "Add to PATH").
2. `node scripts/setup-python.mjs` — makes `src-tauri/python/.venv` and installs `src-tauri/python/requirements.txt` (faster-whisper, Demucs, torch CPU). **With an NVIDIA GPU: `node scripts/setup-python.mjs --cuda`** (the CUDA 12.6 torch; re-running it on a CPU venv swaps torch — pip would otherwise keep the CPU one). The script's last line says whether torch sees the GPU.
3. Restart the app. **Processes → Workers** lists `python-worker` (running) — or the honest reason it is not.
4. `py.info` (the palette, or an agent) says what the environment can do: CUDA, cached models, whether Demucs imports.

## Using it
**The short way:** right-click a video card (or a selection of videos) → **Extract audio & transcribe**. Each video gets its Audio card and a Transcribe card to its right, the transcriptions start at once, and the Word-timeline cards appear as they finish (the original video stays where it is; the Word-timeline card carries its words and the Inspector's Copy SRT / Save .srt…). **Extract audio** alone gives just the Audio card.

**By hand:**
1. Drop / generate a video on the canvas. Click **Transcribe** in the dock (or drag it where you want it).
2. Connect the video's output into the Transcribe card's input — an **Audio** card appears between them.
3. Pick the model (Auto is fine), the language (Auto detects), vocals (Auto = separate for songs when Demucs is there). Press **Run**.
4. Watch the progress on the card (loading the model, separating the vocals, transcribing with the word count). Cancel with the ✕ or in Processes.
5. The **Word-timeline** card appears to the right. Hover it to play; the lit word follows. Open the Inspector for the word list, Copy SRT, Save .srt….

## Commands (`docs/handbook/command-catalog.md` has the rows)
`py.addNode {type, pos?}` · `py.setParams {nodeId, patch}` · `py.extractAudio {nodeIds}` · `py.transcribeVideos {nodeIds, run?}` · `py.insertAudioNode {edgeId}` · `py.transcribe {nodeId}` (= `gen.run` on the card) · `py.getTranscript {nodeId}` → words / segments / language · `py.transcriptSrt {nodeId}` → SubRip text · `py.exportSrt {nodeId}` (UI: a save dialog) · `py.info`.

## Data types and ports
`audio` (a clip's sound), `sound` = audio | video (the transcriber's input, so a video connects directly), `transcript` (the words). The Transcribe card's output and the Word-timeline card's input are kernel-owned (result edges only); the Word-timeline card's output is `video`.

## Honest limits
- The worker's Python environment is NOT bundled — torch and the model weights are gigabytes and hardware-specific; the set-up script is the way, and a missing venv is reported as such on the card and in Processes.
- A generated clip is written once to `%APPDATA%/com.tavio.brollcanvas/python-models/<nodeId>.mp4` so the worker can open it (an asset's own file is read in place).
- The first run of a model downloads it (large-v3-turbo ≈ 1.6 GB, large-v3 ≈ 3 GB) — the card shows "downloading … 412 MB of 1.62 GB" every 2 s; nothing is stalled.
- The worker never freezes the app: it runs below normal priority with half the cores minus one (the app keeps the rest), and the card takes at most five progress updates a second. A long clip still takes long — watch the run in Processes.
- One transcription at a time per worker (a second Run waits in the worker's queue). A long clip on a CPU with large-v3 can take a long time — turbo is the practical CPU choice; the card's progress shows where it is.
- The word strip lights words from the hover preview's time; the Inspector's list follows the shared playhead.
- Other local models (translation, TTS, …) are new `kinds` in the worker + a card in this plugin — the same shape.

## The Audio card, redesigned (2026-09-17)

The Audio card now carries its video's bytes (mirrored fields — a reference, never a copy) with `kind: "audio"` and `status: "ready"`, so it is MEDIA everywhere: it joins the Studio pool (the Media tab, Audio › Extracted), lands on a sequence's audio track (a right-click *Edit in a new sequence* / *Add to the current sequence*, a drop on a timeline), files into the Library (*Send to Library*), and **double-click plays it in the Inspector** — the AudioView: a dark stage with the waveform, the played part lit, a play button, a click to seek; the strip under the canvas shows its timeline and follows the playback. The card itself draws a large mirrored waveform on a dark stage, its length, speed and mute chips, and where it came from. The Inspector's **Adjust › Audio** section sets In / Out (`trim.set`), Speed (`speed.set`), Volume and Mute (`py.setAudioProps` — one undo step); a sequence made from the card carries the volume and mute. Older Audio cards (made before this) still read their source video's bytes.

