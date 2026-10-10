/**
 * The python-models plugin (PY-3, 2026-09-13): the model nodes that run on the
 * user's laptop through the Python worker (src-tauri/python/worker/
 * broll_worker.py, spawned by the Rust supervisor). The first model is
 * transcription: an Audio card (the video's sound), a Transcribe card
 * (Parakeet or Whisper with word timestamps, Demucs vocal separation for
 * songs), and a Captions card — the words with their times, the subtitle
 * cues and the `.srt` file the run wrote; never the video again.
 * Everything declared here is REGISTERED from activate(ctx).
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const PY_COMMAND_NAMES = ["py.addNode", "py.setParams", "py.insertAudioNode", "py.setAudioProps", "py.extractAudio", "py.transcribeVideos", "py.transcribe", "py.getTranscript", "py.transcriptSrt", "py.exportSrt", "py.info"] as const;

export const manifest: PluginManifest = {
  id: "python-models",
  namespace: "py",
  name: "Python models",
  description: "Model nodes that run on this computer through the Python worker — transcription first (Whisper + Demucs).",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    commands: [...PY_COMMAND_NAMES],
    settings: [
      { key: "model", type: "enum", options: ["auto", "parakeet", "large-v3", "large-v3-turbo", "medium", "small", "base"], label: "Speech model", description: "The default for new Transcribe cards: auto (NVIDIA Parakeet-TDT v3 — fast, 25 European languages; Whisper large-v3 when the card asks for a language Parakeet does not know), parakeet, large-v3, large-v3-turbo, medium, small, base. A card's own setting overrides it. The first run of a model downloads it (Parakeet about 2.5 GB, large-v3 about 3 GB).", default: "auto" },
      { key: "separateVocals", type: "enum", options: ["auto", "on", "off"], label: "Separate vocals (Demucs)", description: "The default for new cards: auto (separate when Demucs is installed — best for songs), on, off.", default: "auto" },
    ],
    inspectorSections: [{ id: "py-audio", title: "Audio", tab: "adjust", order: 5 }],
    docs: { entry: "docs/index.md", title: "Python models" },
  },
};
