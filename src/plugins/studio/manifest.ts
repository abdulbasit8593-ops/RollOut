/**
 * The Studio plugin (Phase 9, P9.1-P9.3) — the future editing surface, v0:
 * the ready-video pool of the open canvas, named reorderable sequences, and
 * sequence playback through the one fullscreen player. The reference plugin
 * (P9.3): every KERNEL interaction goes through the public PluginContext —
 * zero kernel singletons imported; the named app-layer exceptions (run(),
 * the media hooks, the project id, the fullscreen slot, the db closer) are
 * documented in docs/index.md and logged as SDK gaps in chapter 17.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "studio",
  namespace: "studio",
  name: "Studio",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "studio", title: "Studio", order: 15, scope: "project", icon: "Clapperboard" }],
    commands: ["studio.listSequences", "studio.createSequence", "studio.addToSequence", "studio.moveClip", "studio.removeClip", "studio.renameSequence", "studio.deleteSequence", "studio.play"],
    docs: { entry: "docs/index.md", title: "Studio" },
  },
};
