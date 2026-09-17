/**
 * The plugin's data types and node manifests (PY-3). Three data types —
 * `audio` (a clip's sound), `sound` (audio OR video: what the transcriber
 * takes, so a video connects directly and the plugin inserts the Audio card
 * for you), `transcript` (the words) — and three node types:
 *
 *   py.audio       video → audio   the extracted-audio card (its waveform)
 *   py.transcribe  sound → transcript (kernel-owned)   the model card (Run)
 *   py.transcript  transcript (kernel-owned) → video   the word-timeline card:
 *                  a VIDEO card that mirrors its source's media and carries
 *                  every word's start and end
 */
import type { DataTypeManifest, NodeTypeManifest, PortSpec } from "../../kernel/protocol/manifests";

export const NODE_AUDIO = "py.audio";
export const NODE_TRANSCRIBE = "py.transcribe";
export const NODE_TRANSCRIPT = "py.transcript";

/** the note anchor every non-text node renders (noteBits.tsx) */
const NOTE_IN: PortSpec = { id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" };

export const PY_DATA_TYPES: DataTypeManifest[] = [
  { id: "sound", name: "Sound", color: "#7dd3a0", accepts: ["audio", "video"], description: "audio OR video — what a transcriber takes; a video connected here gets an Audio card inserted automatically" },
  { id: "transcript", name: "Transcript", color: "#d8b45a", description: "words with their start and end times (the Transcribe card's result)" },
];

export const WHISPER_MODELS = ["auto", "large-v3", "large-v3-turbo", "medium", "small", "base"] as const;
export const LANGUAGES = ["auto", "en", "ur", "hi", "ar", "es", "fr", "de", "it", "pt", "tr", "ru", "ja", "ko", "zh"] as const;
export const VOCALS = ["auto", "on", "off"] as const;

export const PY_NODE_TYPES: NodeTypeManifest[] = [
  {
    id: NODE_AUDIO,
    name: "Audio",
    category: "media",
    ports: [NOTE_IN, { id: "in", dataType: "video", direction: "in", capacity: 1, label: "Video" }, { id: "out", dataType: "audio", direction: "out", capacity: "many", label: "Audio" }],
    defaultInPort: "in",
    defaults: { name: "", sourceNodeId: "", kind: "audio", status: "ready" },
    agent: {
      description: "The audio of the video connected to `in` (drawn as a waveform; its bytes are the video's, mirrored). Feeds a Transcribe card, joins the Studio pool and a sequence's audio track, plays in the Inspector (double-click). Inserted automatically when a video is connected to a transcriber; py.addNode makes one by hand.",
      paramsHint: "data.sourceNodeId is the video card it stands for; data.trim / data.speed (trim.set / speed.set), data.volume / data.muted (py.setAudioProps).",
    },
    ui: { component: "PyAudioNode", minimapColor: "#7dd3a0" },
  },
  {
    id: NODE_TRANSCRIBE,
    name: "Transcribe (Whisper)",
    category: "generators",
    ports: [NOTE_IN, { id: "in", dataType: "sound", direction: "in", capacity: 1, label: "Audio or video" }, { id: "out", dataType: "transcript", direction: "out", capacity: "many", label: "Transcript", system: true }],
    defaultInPort: "in",
    defaults: { model: "auto", language: "auto", separateVocals: "auto", status: "idle" },
    agent: {
      description: "Transcribes the connected audio (or video) word by word on this computer through the Python worker: Whisper (faster-whisper, word timestamps) with Demucs vocal separation for songs. Run it with gen.run (or py.transcribe); the result is a py.transcript card to its right.",
      paramsHint: `data.model (${WHISPER_MODELS.join("|")}), data.language (${LANGUAGES.join("|")}), data.separateVocals (${VOCALS.join("|")}) — set with py.setParams.`,
    },
    ui: {
      component: "PyTranscribeNode",
      minimapColor: "#d8b45a",
      dock: { icon: "Microphone", label: "Transcribe", group: "generate", order: 30, command: "py.addNode", params: { type: NODE_TRANSCRIBE }, draggable: true },
    },
  },
  {
    id: NODE_TRANSCRIPT,
    name: "Word timeline",
    category: "results",
    ports: [NOTE_IN, { id: "in", dataType: "transcript", direction: "in", capacity: 1, label: "From", system: true }, { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Video" }],
    defaults: {},
    agent: {
      description: "A video card with its transcription: every word's start and end (data.words), the language, the segments. It mirrors its source video's media, so it plays, goes fullscreen and joins the Studio pool like any video. py.getTranscript reads the words; py.transcriptSrt renders subtitles.",
      paramsHint: "read-only: data.words[{text,start,end,prob}], data.segments, data.language, data.sourceNodeId.",
    },
    ui: { component: "PyTranscriptNode", minimapColor: { fromData: "avgColor", fallback: "#4a4a4a" } },
  },
];
