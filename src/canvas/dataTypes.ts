/**
 * The four core data types (Phase 6, P6.2/H2), registered at module
 * evaluation. Colours come from today's CSS and are for docs and the minimap
 * only — every media handle stays the same orange in the DOM.
 */
import { registerDataType } from "../kernel/registry/dataTypes";
import type { DataTypeManifest } from "../kernel/protocol/manifests";

export const CORE_DATA_TYPES: DataTypeManifest[] = [
  { id: "image", name: "Image", color: "#ff8a3c", description: "a still image — a dropped image file or a generated image" },
  { id: "video", name: "Video", color: "#ff8a3c", description: "a video clip — a dropped video file or a generated clip" },
  { id: "media", name: "Media", color: "#ff8a3c", accepts: ["image", "video"], description: "image OR video — a generator's ref input accepts both (never sound)" },
  { id: "audio", name: "Audio", color: "#7dd3a0", description: "the sound of a clip — an audio asset, or the python-models Audio card (2026-09-17)" },
  { id: "asset", name: "Asset", color: "#ff8a3c", accepts: ["image", "video", "audio"], description: "image, video OR audio — an asset card's output port resolves to one of them from data.kind (2026-09-17: sound joined)" },
  { id: "annotation", name: "Note", color: "#f2c14e", description: "a text note attached to a node — it changes nothing about what the node does" },
];

for (const t of CORE_DATA_TYPES) registerDataType(t);
