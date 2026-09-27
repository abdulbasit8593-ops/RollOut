/**
 * The four CORE node types as manifests (the text note declares its card —
 * size, header, status — and renders on the node shell; the others follow in
 * their own family steps) (Phase 6, P6.3/H4/H6/H7; FP1-1 moved
 * the two GENERATORS out — they are built by the gen-kit factory from the
 * provider's catalog and registered by `google-flow-nodes/nodes.ts` as
 * `flow.imageGen`/`flow.videoGen`, with the old ids as one-version aliases).
 * Registered at module evaluation, transcribing chapter 05 §5.6.
 */
import "./dataTypes";
import { registerNodeType } from "../kernel/registry/nodeTypes";
import type { NodeTypeManifest } from "../kernel/protocol/manifests";
import { NOTE_IN } from "../kernel/protocol/nodeUi";

const AVG = { fromData: "avgColor", fallback: "#4a4a4a" } as const;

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
    // FP1-5: the Import button of the dock (files also drop straight onto the canvas)
    ui: { component: "AssetNode", minimapColor: AVG, dock: { icon: "Upload", label: "Import", group: "import", order: 90, command: "canvas.importViaPicker" } },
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
