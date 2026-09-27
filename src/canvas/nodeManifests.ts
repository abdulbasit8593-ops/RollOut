/**
 * The four CORE node types as manifests (the text note and the media card
 * declare their cards — size, header, status, media, badges, tags — and
 * render on the node shell; the result cards follow in their family step) (Phase 6, P6.3/H4/H6/H7; FP1-1 moved
 * the two GENERATORS out — they are built by the gen-kit factory from the
 * provider's catalog and registered by `google-flow-nodes/nodes.ts` as
 * `flow.imageGen`/`flow.videoGen`, with the old ids as one-version aliases).
 * Registered at module evaluation, transcribing chapter 05 §5.6.
 */
import "./dataTypes";
import { registerNodeType } from "../kernel/registry/nodeTypes";
import type { NodeTypeManifest } from "../kernel/protocol/manifests";
import { NOTE_IN, type SimpleSize } from "../kernel/protocol/nodeUi";

const AVG = { fromData: "avgColor", fallback: "#4a4a4a" } as const;

/** a picture card's box (the asset's video / image kinds): today's buckets by the media's width / height, the pending box while it is read */
const PICTURE_BOX: SimpleSize = {
  mode: "buckets",
  ratio: { fromData: ["width", "height"], fallback: 0.5625 },
  buckets: [
    { minRatio: 0, w: 172, h: 330 },
    { minRatio: 1, w: 272, h: 189 },
  ],
  pending: { w: 170, h: 236 },
};

export const CORE_NODE_TYPES: NodeTypeManifest[] = [
  {
    id: "asset",
    name: "Media card",
    category: "media",
    ports: [
      NOTE_IN,
      // an asset's output is image OR video — decided per node by data.kind (a placeholder is born kind "video" until probed)
      { id: "out", dataType: "asset", direction: "out", capacity: "many", label: "Media", resolveType: { fromData: "kind" } },
    ],
    defaults: {},
    agent: {
      description: "A dropped or imported media file (image or video) — the raw material. Feeds generators as a reference or a frame; assets are created by canvas.ingestFiles, never by hand.",
      paramsHint: "data.kind is image|video, data.status processing|ready|error; data.path (disk) or data.blobKey (stored bytes).",
    },
    ui: {
      // the node standard (F2a): on the shell. Everything the card shows is the shell's — the picture / hover
      // video / waveform (CardMedia), the overlay title + duration, the tags, the note / like / stack badges;
      // AssetLive is its live body (the card's tooltip). No still body: a still card is its picture alone.
      component: "AssetLive",
      // today's sizes (owner answer 2): landscape 272x189 / portrait 172x330 by the media's ratio, a card still
      // being read 170x236; a sound card 300x150
      size: { mode: "switch", field: "kind", cases: { video: PICTURE_BOX, image: PICTURE_BOX, audio: { mode: "fixed", w: 300, h: 150 } }, default: PICTURE_BOX },
      header: {
        variant: "overlay",
        title: "displayName",
        chips: [{ id: "duration", fromData: "durationSec", format: "duration", when: { field: "kind", oneOf: ["video", "audio"] } }],
      },
      // problems only (a probe that is running, a file that could not be read); the old words through the legacy adapter
      status: { pill: "problems" },
      // a video's poster (an image's own bytes when it has no poster) at the card's tier, the clip on hover intent, the grade
      media: { picture: "poster", hover: "video", grade: true },
      badges: ["note", "like", "stack"],
      tags: [
        { id: "uploaded", label: "uploaded", when: { field: "origin", equals: "uploaded" } },
        { id: "session", label: "session", when: { field: "ephemeral", truthy: true }, title: "A session file: it is gone when the app restarts" },
        { id: "dup", label: "dup", tone: "note", when: { field: "dup", truthy: true }, title: "This file is on the canvas already" },
      ],
      minimapColor: AVG,
      // FP1-5: the Import button of the dock (files also drop straight onto the canvas)
      dock: { icon: "Upload", label: "Import", group: "import", order: 90, command: "canvas.importViaPicker" },
    },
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
      description: "One result of a video generator's Run. Its `in` port is kernel-owned (the result edge); its clip can feed a video generator as an ingredient when that generator's model accepts video references.",
      paramsHint: "data.status queued|generating|ready|failed|cancelled; data.picked marks the chosen take; created by gen.run.",
    },
    ui: { component: "GenVideoNode", minimapColor: AVG },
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
    ui: {
      // the node standard (F1): on the shell. TextNode is the LIVE body (the textarea), NoteStill the pure still.
      component: "TextNode",
      still: "NoteStill",
      // the ONE measured type: a fixed width, the height follows the text (measured by the shell while live, clamped)
      size: { mode: "auto", w: 220, minH: 72, maxH: 480 },
      header: { variant: "bar", icon: "Note", title: "typeName", tone: "note" },
      status: { pill: "none" },
      minimapColor: "#2dd4bf",
      // FP1-5: the Note button of the dock
      dock: { icon: "StickyNote", label: "Note", group: "tools", order: 0, command: "canvas.addTextNote" },
    },
  },
];

// FP1-1: the `videoRefsAllowed` predicate is registered by the gen-kit factory
// (catalog-driven — the selected model's capabilities decide), not here.

for (const m of CORE_NODE_TYPES) registerNodeType(m);
