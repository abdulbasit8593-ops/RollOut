/**
 * The plugin's data types and node manifests. Two data types — `sound`
 * (audio OR video: what the transcriber takes, so a video connects directly
 * and the plugin inserts the Audio card for you) and `transcript` (the
 * words); `audio` (a clip's sound) is core's (src/canvas/dataTypes.ts) — and
 * three node types:
 *
 *   py.audio       video → audio   the extracted-audio card (its waveform)
 *   py.transcribe  sound → transcript (kernel-owned)   the model card (Run)
 *   py.transcript  transcript (kernel-owned) → video   the word-timeline card:
 *                  a VIDEO card that mirrors its source's media and carries
 *                  every word's start and end
 *
 * Each one declares its card for the node shell (the node standard, S7):
 * the box, the bar header, the status pill, the media layer, the badges —
 * the bodies (a pure STILL and an interactive LIVE one per type) draw only
 * what is their own. The chips functions (chips.ts) register in activate()
 * before these manifests.
 */
import type { DataTypeManifest, NodeTypeManifest } from "../../kernel/protocol/manifests";
import { NOTE_IN } from "../../kernel/protocol/nodeUi";
import { AUDIO_CHIPS_ID, TRANSCRIPT_CHIPS_ID } from "./chips";

export const NODE_AUDIO = "py.audio";
export const NODE_TRANSCRIBE = "py.transcribe";
export const NODE_TRANSCRIPT = "py.transcript";

export const PY_DATA_TYPES: DataTypeManifest[] = [
  { id: "sound", name: "Sound", color: "#7dd3a0", accepts: ["audio", "video"], description: "audio OR video — what a transcriber takes; a video connected here gets an Audio card inserted automatically" },
  { id: "transcript", name: "Transcript", color: "#d8b45a", description: "words with their start and end times (the Transcribe card's result)" },
];

/** the Word-timeline card's width and its word strip's height, canvas px (the manifest's box; the strip draws from them) */
export const TRANSCRIPT_W = 320;
export const WORD_STRIP_H = 64;

/** the speech models a Transcribe card offers: Parakeet (NVIDIA, the default through "auto") and the Whisper sizes */
export const WHISPER_MODELS = ["auto", "parakeet", "large-v3", "large-v3-turbo", "medium", "small", "base"] as const;
export const LANGUAGES = ["auto", "en", "ur", "hi", "ar", "es", "fr", "de", "it", "pt", "tr", "ru", "ja", "ko", "zh"] as const;
export const VOCALS = ["auto", "on", "off"] as const;

export const PY_NODE_TYPES: NodeTypeManifest[] = [
  {
    id: NODE_AUDIO,
    name: "Audio",
    category: "media",
    ports: [NOTE_IN, { id: "in", dataType: "video", direction: "in", capacity: 1, label: "Video" }, { id: "out", dataType: "audio", direction: "out", capacity: "many", label: "Audio" }],
    defaultInPort: "in",
    defaults: { name: "", sourceNodeId: "", kind: "audio" },
    agent: {
      description: "The audio of the video connected to `in` (drawn as a waveform; its bytes are the video's, mirrored). Feeds a Transcribe card, joins the Studio pool and a sequence's audio track, plays in the Inspector (double-click). Inserted automatically when a video is connected to a transcriber; py.addNode makes one by hand.",
      paramsHint: "data.sourceNodeId is the video card it stands for; data.trim / data.speed (trim.set / speed.set), data.volume / data.muted (py.setAudioProps).",
    },
    ui: {
      component: "AudioLive",
      still: "AudioStill",
      // today's box (the old SIZES table): the waveform stage under a bar header
      size: { mode: "fixed", w: 300, h: 150 },
      header: { variant: "bar", icon: "Waveform", title: "displayName", chipsFn: AUDIO_CHIPS_ID },
      status: { pill: "none" },
      // its persisted waveform (CardWave: never a decode of the file on the card); an older card without mirrored bytes draws its video's
      media: { picture: "none", hover: "none", wave: true, sourceFallback: true },
      badges: ["note"],
      minimapColor: "#7dd3a0",
    },
  },
  {
    id: NODE_TRANSCRIBE,
    name: "Transcribe",
    category: "generators",
    ports: [NOTE_IN, { id: "in", dataType: "sound", direction: "in", capacity: 1, label: "Audio or video" }, { id: "out", dataType: "transcript", direction: "out", capacity: "many", label: "Transcript", system: true }],
    defaultInPort: "in",
    defaults: { model: "auto", language: "auto", separateVocals: "auto" },
    agent: {
      description: "Transcribes the connected audio (or video) word by word on this computer through the Python worker: NVIDIA Parakeet-TDT v3 by default (25 languages, word timestamps), Whisper large-v3 for the languages Parakeet does not know (auto decides from data.language), Demucs vocal separation for songs. Run it with gen.run (or py.transcribe); the result is a captions card (py.transcript) to its right.",
      paramsHint: `data.model (${WHISPER_MODELS.join("|")}), data.language (${LANGUAGES.join("|")}), data.separateVocals (${VOCALS.join("|")}) — set with py.setParams.`,
    },
    ui: {
      component: "TranscribeLive",
      still: "TranscribeStill",
      size: { mode: "fixed", w: 300, h: 220 },
      header: { variant: "bar", icon: "Microphone", title: "displayName" },
      // a tool card: its status always shows (Idle / Queued · 1 ahead / Transcribing 42% / Done · 812 words · en / Failed)
      status: { pill: "always", verb: "Transcribing" },
      badges: ["note"],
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
    ui: {
      component: "TranscriptLive",
      still: "TranscriptStill",
      // today's box (owner answer 2 — nothing moves): 320 wide, the picture at most 1.2x its width (16:9 when unknown),
      // the 64 px word strip under it; the bar header is taken from the picture, as the old head row was
      size: { mode: "width", w: TRANSCRIPT_W, ratio: { fromData: ["width", "height"], fallback: 16 / 9, clamp: [1 / 1.2, 4] }, chrome: { bottom: WORD_STRIP_H } },
      header: { variant: "bar", icon: "ClosedCaptioning", title: "displayName", chipsFn: TRANSCRIPT_CHIPS_ID },
      status: { pill: "none" },
      // a video card: the mirrored poster (contain), the clip on hover intent — the lit word follows it (clocks.hover)
      media: { picture: "poster", hover: "video", fit: "contain" },
      badges: ["note", "fullscreen"],
      minimapColor: { fromData: "avgColor", fallback: "#4a4a4a" },
    },
  },
];
