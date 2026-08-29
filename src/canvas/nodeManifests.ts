/**
 * The six core node types as manifests (Phase 6, P6.3/H4/H6/H7) — a
 * transcription of chapter 05 §5.6 and the rulebook, registered at module
 * evaluation together with the ONE piece of code a manifest cannot hold: the
 * `videoRefsAllowed` predicate on the video generator's `ref` port.
 *
 * Defaults are TODAY's (`defaultGenData`): an image generator is born with
 * `DEFAULT_MODEL`/`DEFAULT_ASPECT`/`DEFAULT_BATCH`; a video generator is born
 * `omni-flash` — the dock behaviour since day one — while `DEFAULT_VIDEO_MODEL`
 * still says `veo-3-1`. That dual default is fixed in P6.3b, after the user's
 * answer (a money path); until then this file changes nothing.
 */
import "./dataTypes";
import { registerConnectionPredicate, registerNodeType } from "../kernel/registry/nodeTypes";
import type { NodeTypeManifest, PortSpec } from "../kernel/protocol/manifests";
import { DEFAULT_ASPECT, DEFAULT_BATCH, DEFAULT_DURATION, DEFAULT_MODEL, DEFAULT_VIDEO_MODE, DEFAULT_VIDEO_MODEL, videoRefsAllowed } from "../gen/models";
import type { VideoMode, VideoModelId } from "../types";

/** Every non-text node renders the note anchor (noteBits.tsx) — a text note may attach to any of them. */
const NOTE_IN: PortSpec = { id: "note", dataType: "annotation", direction: "in", capacity: "many", label: "Note" };
const AVG = { fromData: "avgColor", fallback: "#4a4a55" } as const;

export const CORE_NODE_TYPES: NodeTypeManifest[] = [
  {
    id: "asset",
    name: "Media card",
    category: "media",
    ports: [
      NOTE_IN,
      // an asset's output is image OR video — decided per node by data.kind (a placeholder is born kind "video" until probed)
      { id: "out", dataType: "media", direction: "out", capacity: "many", label: "Media", resolveType: { fromData: "kind" } },
    ],
    defaults: {},
    agent: {
      description: "A dropped or imported media file (image or video) — the raw material. Feeds generators as a reference or a frame; assets are created by canvas.ingestFiles, never by hand.",
      paramsHint: "data.kind is image|video, data.status processing|ready|error; data.path (disk) or data.blobKey (stored bytes).",
    },
    ui: { component: "AssetNode", minimapColor: AVG },
  },
  {
    id: "genImage",
    name: "Generated image",
    category: "results",
    ports: [
      NOTE_IN,
      { id: "in", dataType: "image", direction: "in", capacity: 1, label: "From generator", system: true },
      { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Image" },
    ],
    defaults: {},
    agent: {
      description: "One result of an image generator's Run. Its `in` port is kernel-owned (the result edge); its output can feed another generator.",
      paramsHint: "data.status queued|generating|ready|failed|cancelled; data.picked marks the chosen take; created by gen.run.",
    },
    ui: { component: "GenImageNode", minimapColor: AVG },
  },
  {
    id: "genVideo",
    name: "Generated video",
    category: "results",
    ports: [
      NOTE_IN,
      { id: "in", dataType: "video", direction: "in", capacity: 1, label: "From generator", system: true },
      { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Video" },
    ],
    defaults: {},
    agent: {
      description: "One result of a video generator's Run. Its `in` port is kernel-owned (the result edge); its clip can feed an Omni Flash generator as an ingredient.",
      paramsHint: "data.status queued|generating|ready|failed|cancelled; data.picked marks the chosen take; created by gen.run.",
    },
    ui: { component: "GenVideoNode", minimapColor: AVG },
  },
  {
    id: "imageGen",
    name: "Image generator",
    category: "generators",
    ports: [
      NOTE_IN,
      { id: "ref", dataType: "image", direction: "in", capacity: "many", label: "References" },
      // kernel-owned: only resultEdge writes from a generator (a generator is never a user-drawn source)
      { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Results", system: true },
    ],
    defaults: { prompt: "", model: DEFAULT_MODEL, aspect: DEFAULT_ASPECT, batch: DEFAULT_BATCH },
    agent: {
      description: "Turns a prompt (plus image references) into N image results. Connect images to `ref`; run it with gen.run.",
      paramsHint: "data.prompt (string), data.model (nano-banana-pro|nano-banana-2), data.aspect (16:9|4:3|1:1|3:4|9:16), data.batch (1-4) — set with canvas.setNodeParams.",
    },
    ui: { component: "ImageGenNode", minimapColor: "#a78bfa" },
  },
  {
    id: "videoGen",
    name: "Video generator",
    category: "generators",
    // a handle-less connection lands on `ref` (the rulebook's videoGen default)
    defaultInPort: "ref",
    ports: [
      NOTE_IN,
      { id: "ref", dataType: "media", direction: "in", capacity: "many", label: "Ingredients", predicate: "videoRefsAllowed" },
      { id: "frameFirst", dataType: "image", direction: "in", capacity: 1, label: "First frame", slot: "first" },
      { id: "frameLast", dataType: "image", direction: "in", capacity: 1, label: "Last frame", slot: "last" },
      { id: "out", dataType: "video", direction: "out", capacity: "many", label: "Results", system: true },
    ],
    // TODAY's dock default (defaultGenData): omni-flash — NOT DEFAULT_VIDEO_MODEL (veo-3-1). Unified in P6.3b.
    defaults: { prompt: "", videoModel: "omni-flash", mode: DEFAULT_VIDEO_MODE, durationSec: DEFAULT_DURATION, batch: DEFAULT_BATCH },
    agent: {
      description: "Turns a prompt (plus references) into N video results. Frames mode: one first-frame and one last-frame image. Ingredients mode: many image references, and video references too on Omni Flash. Run it with gen.run.",
      paramsHint: "data.prompt, data.videoModel (veo-3-1|omni-flash), data.mode (frames|ingredients), data.durationSec (model-dependent), data.batch (1-4) — set with canvas.setNodeParams.",
    },
    ui: { component: "VideoGenNode", minimapColor: "#2dd4bf" },
  },
  {
    id: "text",
    name: "Text note",
    category: "notes",
    ports: [{ id: "note-out", dataType: "annotation", direction: "out", capacity: "many", label: "Attach to…" }],
    defaults: { text: "" },
    agent: {
      description: "A sticky note. Drag from its edge onto any other node to attach it; it never changes what that node does.",
      paramsHint: "data.text (string); created by canvas.addTextNote.",
    },
    ui: { component: "TextNode", minimapColor: "#2dd4bf" },
  },
];

// Video references are legal ONLY on Omni Flash in Ingredients mode; image references always. A node without a
// model/mode follows the constants — the rulebook's fallback, unchanged until P6.3b.
registerConnectionPredicate("videoRefsAllowed", ({ target, sourceType }) => {
  if (sourceType !== "video") return true;
  const d = target.data as { videoModel?: VideoModelId; mode?: VideoMode };
  return videoRefsAllowed(d.videoModel ?? DEFAULT_VIDEO_MODEL, d.mode ?? DEFAULT_VIDEO_MODE);
});

for (const m of CORE_NODE_TYPES) registerNodeType(m);
