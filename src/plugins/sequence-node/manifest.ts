/**
 * The sequence-node plugin (2026-09-17): a SEQUENCE CARD on the canvas — a
 * multi-track timeline that lives among the videos it is made of. Right-click
 * a video (or a batch) → "Edit in a new sequence" makes one beside it; a
 * double-click on the card makes it the CURRENT sequence (the strip under
 * the canvas shows it, the Inspector plays it); "Add to the current
 * sequence" on other videos appends them; the + on the strip makes an empty
 * one and asks which videos to add. The timeline document itself is the
 * Studio's (`broll-studio`, tagged `origin { canvasId, nodeId }`), so every
 * studio.* command edits it, the Studio tab lists it in Media › Subprojects
 * as a compound entry, and a compound made from it stays LINKED — edits on
 * either side show on the other.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const SEQ_COMMAND_NAMES = ["seq.create", "seq.new", "seq.addTo", "seq.setCurrent", "seq.pickVideos"] as const;

export const NODE_SEQUENCE = "seq.sequence";

export const manifest: PluginManifest = {
  id: "sequence-node",
  namespace: "seq",
  name: "Sequence node",
  description: "A sequence card on the canvas: a multi-track timeline made of the videos around it, edited under the canvas and in the Studio alike.",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    commands: [...SEQ_COMMAND_NAMES],
    docs: { entry: "docs/index.md", title: "Sequence node" },
  },
};
