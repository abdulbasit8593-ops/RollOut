/**
 * The Processes plugin (Phase 7, P7.5.1) — the first core tab converted to a
 * contribution: what the kernel is doing right now (runs, queue, cancel).
 * Zero coupling beyond the kernel and the bus, which is why it goes first.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "processes",
  namespace: "processes",
  name: "Processes",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "processes", title: "Processes", order: 30, scope: "global", icon: "Activity" }],
    docs: { entry: "docs/index.md", title: "Processes" },
  },
};
