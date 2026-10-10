/**
 * The plugin's data types and node manifests. Two data types — `sound`
 * (audio OR video: what the transcriber takes, so a video connects directly
 * and the plugin inserts the Audio card for you) and `transcript` (the
 * words); `audio` (a clip's sound) is core's (src/canvas/dataTypes.ts) — and
 * three node types:
 *
 *   py.audio       video → audio   the extracted-audio card (its waveform)
 *   py.transcribe  sound → transcript (kernel-owned)   the model card (Run)
 *   py.transcript  transcript (kernel-owned) → transcript   the CAPTIONS card:
 *                  the words with their times, the subtitle cues and the
 *                  `.srt` file the run wrote — never the video again
 *
 * Each one declares its card for the node shell (the node standard, S7):
 * the box, the bar header, the status pill, the media layer, the badges —
 * the bodies (a pure STILL and an interactive LIVE one per type) draw only
 * what is their own. The chips functions (chips.ts) register in activate()
 * before these manifests.
 */
import type { DataTypeManifest, NodeTypeManifest } from "../../kernel/protocol/manifests";
import { AUDIO_CHIPS_ID, TRANSCRIPT_CHIPS_ID } from "./chips";

export const NODE_AUDIO = "py.audio";
export const NODE_TRANSCRIBE = "py.transcribe";
export const NODE_TRANSCRIPT = "py.transcript";

export const PY_DATA_TYPES: DataTypeManifest[] = [
  { id: "sound", name: "Sound", color: "#7dd3a0", accepts: ["audio", "video"], description: "audio OR video — what a transcriber takes; a video connected here gets an Audio card inserted automatically" },
  { id: "transcript", name: "Transcript", color: "#d8b45a", description: "words with their start and end times (the Transcribe card's result)" },
];

/** the Captions card's box, canvas px: the bar header, three subtitle lines, the foot */
export const CAPTIONS_BOX = { w: 320, h: 200 } as const;

/** the speech models a Transcribe card offers: Parakeet (NVIDIA, the default through "auto") and the Whisper sizes */
export const WHISPER_MODELS = ["auto", "parakeet", "large-v3", "large-v3-turbo", "medium", "small", "base"] as const;
export const LANGUAGES = ["auto", "en", "ur", "hi", "ar", "es", "fr", "de", "it", "pt", "tr", "ru", "ja", "ko", "zh"] as const;
export const VOCALS = ["auto", "on", "off"] as const;

export const PY_NODE_TYPES: NodeTypeManifest[] = [
  {
    id: NODE_AUDIO,
    name: "Audio",
    category: "media",
    ports: [{ id: "in", dataType: "video", direction: "in", capacity: 1, label: "Video" }, { id: "out", dataType: "audio", direction: "out", capacity: "many", label: "Audio" }],
    defaultInPort: "in",
    defaults: { name: "", sourceNodeId: "", kind: "audio" },
    agent: {
      description: "The audio of the video connected to `in` (drawn as a waveform; its bytes are the video's, mirrored). Feeds a Transcribe card, joins the Studio pool and a sequence's audio track, plays in the Inspector (double-click). Inserted automatically when a video is connected to a transcriber; py.addNode makes one by hand.",
      paramsHint: "data.sourceNodeId is the video card it stands for; data.trim / data.speed (trim.set / speed.set), data.volume / data.muted (py.setAudioProps).",
      dataKeys: ["name", "kind", "sourceNodeId", "trim", "speed", "volume", "muted", "durationSec", "mediaDurationSec", "width", "height"],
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
      minimapColor: "#7dd3a0",
    },
  },
  {
    id: NODE_TRANSCRIBE,
    name: "Transcribe",
    category: "generators",
    ports: [{ id: "in", dataType: "sound", direction: "in", capacity: 1, label: "Audio or video" }, { id: "out", dataType: "transcript", direction: "out", capacity: "many", label: "Transcript", system: true }],
    defaultInPort: "in",
    defaults: { model: "auto", language: "auto", separateVocals: "auto" },
    agent: {
      description: "Transcribes the connected audio (or video) word by word on this computer through the Python worker: NVIDIA Parakeet-TDT v3 by default (25 languages, word timestamps), Whisper large-v3 for the languages Parakeet does not know (auto decides from data.language), Demucs vocal separation for songs. Run it with gen.run (or py.transcribe); the result is a captions card (py.transcript) to its right.",
      paramsHint: `data.model (${WHISPER_MODELS.join("|")}), data.language (${LANGUAGES.join("|")}), data.separateVocals (${VOCALS.join("|")}) — set with py.setParams.`,
      dataKeys: ["name", "model", "language", "separateVocals"],
    },
    ui: {
      component: "TranscribeLive",
      still: "TranscribeStill",
      size: { mode: "fixed", w: 320, h: 156 },
      header: { variant: "bar", icon: "Microphone", title: "displayName" },
      // a tool card: its status always shows (Idle / Queued · 1 ahead / Transcribing 42% / Done · 812 words · en / Failed)
      status: { pill: "always", verb: "Transcribing" },
      minimapColor: "#d8b45a",
      dock: { icon: "Microphone", label: "Transcribe", group: "generate", order: 30, command: "py.addNode", params: { type: NODE_TRANSCRIBE }, draggable: true },
    },
  },
  {
    id: NODE_TRANSCRIPT,
    name: "Captions",
    category: "results",
    ports: [{ id: "in", dataType: "transcript", direction: "in", capacity: 1, label: "From", system: true }, { id: "out", dataType: "transcript", direction: "out", capacity: "many", label: "Captions" }],
    defaults: {},
    agent: {
      description: "The captions a Transcribe card produced: every word's start and end (data.words — the exact moment each word was spoken), the subtitle cues built from them (data.segments: a sentence, a pause, 42 characters or 5 s each), the language, and the two .srt files the run wrote beside a disk video, else under the app's data folder (data.srtPath = the captions, data.wordsSrtPath = one cue per word). Not a video: the source stays its own card (data.sourceNodeId). py.getTranscript reads the words; py.transcriptSrt renders SubRip text (words: true = word by word); py.exportSrt saves it through a dialog.",
      paramsHint: "read-only: data.words[{text,start,end,prob?}], data.segments[{start,end,text}], data.language, data.model, data.sourceNodeId, data.srtPath?, data.wordsSrtPath?.",
      // the words and cues stay out of graph.get (hundreds of entries per card) — py.getTranscript reads them; the facts and the two file paths ride
      dataKeys: ["name", "language", "model", "device", "durationSec", "vocalsSeparated", "sourceNodeId", "transcriberId", "srtPath", "wordsSrtPath", "transcribedAt"],
    },
    ui: {
      component: "CaptionsLive",
      still: "CaptionsStill",
      size: { mode: "fixed", w: CAPTIONS_BOX.w, h: CAPTIONS_BOX.h },
      header: { variant: "bar", icon: "ClosedCaptioning", title: "displayName", chipsFn: TRANSCRIPT_CHIPS_ID },
      status: { pill: "none" },
      // no media layer: the card shows text (its source video keeps the picture, the hover clip and the fullscreen)
      minimapColor: "#d8b45a",
    },
  },
];
