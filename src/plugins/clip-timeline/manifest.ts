/**
 * The clip-timeline plugin (2026-09-16): the canvas's bottom TIMELINE — the
 * selected video card as three tracks (captions · picture · sound), a ruler,
 * the shared playhead, trim handles — in the `canvas-bottom` panel slot.
 * Everything declared here is REGISTERED from activate(ctx).
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const CTL_COMMAND_NAMES = ["ctl.toggle", "ctl.seek", "ctl.zoom"] as const;

export const manifest: PluginManifest = {
  id: "clip-timeline",
  namespace: "ctl",
  name: "Clip timeline",
  description: "The selected video's timeline under the canvas — captions, picture and waveform tracks with the playhead and trim handles.",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    commands: [...CTL_COMMAND_NAMES],
    docs: { entry: "docs/index.md", title: "Clip timeline" },
  },
};
