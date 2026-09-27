/**
 * Neutral node types for the declared-geometry tests (node standard S3, rebuild
 * step N2). No bundled type declares `ui.size` yet, so the rules are shown on
 * test manifests — decided by the manifest, never by a real type id.
 *
 * - `geo.card`  — fixed 300x160, bar header (renders on the shell: gets handles); a note in, a media in, an image out
 * - `geo.pic`   — buckets by the media's pixel size, NO header (declared size, no handles: a legacy component)
 * - `geo.note`  — auto {w 220, minH 72, maxH 480}, bar header (the measured type)
 * - `geo.plain` — registered, no `ui.size` (every bundled type today): left by identity
 * - `weather.card` is never registered (I20)
 */
import type { Node } from "@xyflow/react";
import "../../src/canvas/nodeManifests"; // the core data types (media, image, annotation) the ports name
import type { NodeTypeManifest } from "../../src/kernel/protocol/manifests";
import { NOTE_IN } from "../../src/kernel/protocol/nodeUi";
import { registerNodeType, unregisterNodeType } from "../../src/kernel/registry/nodeTypes";

const base = (id: string, ui: NodeTypeManifest["ui"], ports: NodeTypeManifest["ports"] = [], defaults: Record<string, unknown> = {}): NodeTypeManifest => ({
  id,
  name: id,
  category: "test",
  ports,
  defaults,
  agent: { description: `the ${id} test card` },
  ui,
});

export const GEO_CARD = base(
  "geo.card",
  { component: "TextNode", size: { mode: "fixed", w: 300, h: 160 }, header: { variant: "bar" } },
  [
    NOTE_IN,
    { id: "in", dataType: "media", direction: "in", capacity: "many", label: "Input" },
    { id: "out", dataType: "image", direction: "out", capacity: "many", label: "Output" },
  ],
  { prompt: "", mode: "a" },
);

export const GEO_PIC = base(
  "geo.pic",
  {
    component: "TextNode",
    size: {
      mode: "buckets",
      ratio: { fromData: ["width", "height"], fallback: 0.5625 },
      buckets: [
        { minRatio: 0, w: 172, h: 330 },
        { minRatio: 1, w: 272, h: 189 },
      ],
      pending: { w: 170, h: 236 },
    },
  },
  [{ id: "out", dataType: "image", direction: "out", capacity: "many", label: "Output" }],
);

export const GEO_NOTE = base("geo.note", { component: "TextNode", size: { mode: "auto", w: 220, minH: 72, maxH: 480 }, header: { variant: "bar" } }, [], { text: "" });

export const GEO_PLAIN = base("geo.plain", { component: "TextNode" }, [{ id: "out", dataType: "image", direction: "out", capacity: "many", label: "Output" }]);

export const GEO_TYPES = [GEO_CARD, GEO_PIC, GEO_NOTE, GEO_PLAIN];

export function registerGeoTypes(): void {
  for (const m of GEO_TYPES) registerNodeType(m, { replace: true });
}

export function unregisterGeoTypes(): void {
  for (const m of GEO_TYPES) unregisterNodeType(m.id);
}

export const at = (id: string, type: string, data: Record<string, unknown>, over: Partial<Node> = {}): Node => ({ id, type, position: { x: 10, y: 20 }, data, ...over });
