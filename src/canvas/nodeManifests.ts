/**
 * The four CORE node types as manifests (each declares its card — size,
 * header, status, media, badges, tags — and renders on the node shell) (Phase 6, P6.3/H4/H6/H7; FP1-1 moved
 * the two GENERATORS out — they are built by the gen-kit factory from the
 * provider's catalog and registered by `google-flow-nodes/nodes.ts` as
 * `flow.imageGen`/`flow.videoGen`, with the old ids as one-version aliases).
 * Registered at module evaluation, transcribing chapter 05 §5.6.
 */
import "./dataTypes";
import { registerChipsFn, registerNodeType } from "../kernel/registry/nodeTypes";
import type { NodeTypeManifest } from "../kernel/protocol/manifests";
import { NOTE_IN, type ChipSpec, type SimpleSize, type StatusUi } from "../kernel/protocol/nodeUi";
import { MODEL_CHIP_ID, modelChips } from "../plugins/gen-kit/modelChip";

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

/**
 * a generated result's box (genImage / genVideo): today's table by the REQUESTED aspect (owner answer 2 — it never
 * moves when the bytes arrive): 16:9 276x155, 4:3 248x186, 1:1 220x220, 3:4 186x248, 9:16 176x313; no aspect = 9:16
 */
const RESULT_BOX: SimpleSize = {
  mode: "buckets",
  ratio: { aspectField: "aspect", fallback: 9 / 16 },
  buckets: [
    { minRatio: 0, w: 176, h: 313 },
    { minRatio: 0.66, w: 186, h: 248 },
    { minRatio: 0.9, w: 220, h: 220 },
    { minRatio: 1.15, w: 248, h: 186 },
    { minRatio: 1.5, w: 276, h: 155 },
  ],
};

/** a result is born FOR a run: queued / running / failed / cancelled cover its picture with the plate (Cancel on a live card); empty with no run = interrupted */
const RESULT_STATUS: StatusUi = { pill: "problems", orphan: "interrupted", plate: true };

/** the "generated" tag, once the take has its bytes */
const GENERATED_TAG: ChipSpec = { id: "generated", label: "generated", when: { field: "blobKey", truthy: true } };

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
      paramsHint: "data.kind is image|video|audio; data.path (disk) or data.blobKey (stored bytes). Readiness is a fact, not a word: graph.get gives mediaReady (bytes named, metadata read, not unreadable; false until the file has been read) and the derived status (failed with lastRun.error when the file cannot be read).",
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
      paramsHint: "Created by gen.run; data.picked marks the chosen take. graph.get gives the DERIVED status (queued|running while the run is live, then done|failed|cancelled|interrupted with lastRun) and mediaReady once the bytes landed.",
    },
    ui: {
      // the node standard (F2b): on the shell — the picture and the grade (CardMedia), the overlay title, the model
      // chip while it has no bytes, the plate while it is not ready, the note / like / pick / fullscreen / stack badges
      component: "ResultLive",
      size: RESULT_BOX,
      header: { variant: "overlay", title: "displayName", chipsFn: MODEL_CHIP_ID },
      status: RESULT_STATUS,
      media: { picture: "self", hover: "none", grade: true },
      badges: ["note", "like", "pick", "fullscreen", "stack"],
      tags: [GENERATED_TAG],
      minimapColor: AVG,
    },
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
      paramsHint: "Created by gen.run; data.picked marks the chosen take. graph.get gives the DERIVED status (queued|running while the run is live, then done|failed|cancelled|interrupted with lastRun) and mediaReady once the bytes landed.",
    },
    ui: {
      // as the generated image, plus the clip on hover intent over its kept poster and the duration chip
      component: "ResultLive",
      size: RESULT_BOX,
      header: {
        variant: "overlay",
        title: "displayName",
        chips: [{ id: "duration", fromData: "durationSec", format: "duration" }],
        chipsFn: MODEL_CHIP_ID,
      },
      status: RESULT_STATUS,
      media: { picture: "poster", hover: "video", grade: true },
      badges: ["note", "like", "pick", "fullscreen", "stack"],
      tags: [GENERATED_TAG],
      minimapColor: AVG,
    },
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

// the result cards' model chip (the label from the ACTIVE provider's catalog — I15) is named by their manifests, so it registers first
registerChipsFn(MODEL_CHIP_ID, modelChips);
for (const m of CORE_NODE_TYPES) registerNodeType(m);
