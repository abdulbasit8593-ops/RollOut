/**
 * The replay plugin's manifest (namespace `replay`): a generation provider
 * that answers from a RECORDED kit folder instead of making anything, so the
 * whole harness can be shown and tested without spending a credit. No tab:
 * its three settings render in Settings → Plugins. Its commands read the kit
 * and start a demo plan from it.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "replay",
  namespace: "replay",
  name: "Replay",
  description: "A generation provider that hands back pictures and clips recorded earlier, with simulated costs — nothing is generated or charged.",
  version: "0.1.0",
  apiVersion: 1,
  contributes: {
    settings: [
      {
        key: "sourcePath",
        type: "string",
        label: "Recorded kit folder",
        description: "The folder of a recorded kit whose pictures and clips replay hands back. Empty = replay has nothing to answer with.",
        default: "",
      },
      {
        key: "creditsPerVideo",
        type: "number",
        label: "Simulated credits per video",
        description: "What one replayed video counts in the spend records. Simulated: nothing is charged.",
        default: 10,
      },
      {
        key: "creditsPerImage",
        type: "number",
        label: "Simulated credits per image",
        description: "What one replayed picture counts in the spend records. Simulated: nothing is charged.",
        default: 0,
      },
    ],
    commands: ["replay.status", "replay.newDemoPlan", "replay.proposePlan"],
    docs: { entry: "docs/index.md", title: "Replay" },
  },
};
