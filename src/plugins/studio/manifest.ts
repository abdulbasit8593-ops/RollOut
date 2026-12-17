/**
 * The Studio plugin's manifest (Phase 9 → FP2-4): the project-scoped tab,
 * the Phase 9 sequence commands (kept), the timeline's commands, and its
 * docs. Everything declared here is REGISTERED from activate(ctx).
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";
import { TIMELINE_COMMAND_NAMES } from "./timeline/commandNames";
import { LAYOUT_COMMAND_NAMES } from "./layout/commands";

export const manifest: PluginManifest = {
  id: "studio",
  namespace: "studio",
  name: "Studio",
  version: "2.0.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "studio", title: "Studio", order: 15, scope: "project", icon: "Clapperboard" }],
    commands: ["studio.listSequences", "studio.createSequence", "studio.addToSequence", "studio.moveClip", "studio.removeClip", "studio.renameSequence", "studio.deleteSequence", "studio.duplicateSequence", "studio.play", "studio.toggleCanvasTimeline", "studio.openCanvasSequence", "studio.createCanvasSequence", "studio.setMediaView", "studio.export", ...TIMELINE_COMMAND_NAMES, ...LAYOUT_COMMAND_NAMES, "studio.createSequenceFromMedia"],
    docs: { entry: "docs/index.md", title: "Studio" },
  },
};
