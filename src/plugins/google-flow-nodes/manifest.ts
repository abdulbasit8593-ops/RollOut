/**
 * The Google Flow provider plugin (FP1-1, spec §3.1) — deliberately the SAME
 * shape a third-party provider plugin would have: the wire client, the
 * declarative models.json, the money-path settings (test mode = dangerous,
 * SPEND to disarm), its Settings section, and docs. Higgsfield/HeyGen copy
 * this folder, swap the client + catalog, and are done in an afternoon.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";
import { GF_SETTINGS } from "./settings";

export const manifest: PluginManifest = {
  id: "google-flow-nodes",
  namespace: "flow",
  name: "Google Flow",
  description: "Generation through Google Flow via the local FlowPilot service — the reference generation provider.",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    commands: ["flow.uploadMedia", "flow.downloadOptions", "flow.downloadMedia", "flow.pickDownload", "flow.listProjects", "flow.useProject"],
    settings: GF_SETTINGS,
    settingsSections: [{ id: "google-flow", title: "Google Flow", order: 45 }],
    docs: { entry: "docs/index.md", title: "Google Flow" },
  },
};
