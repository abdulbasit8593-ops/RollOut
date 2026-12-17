/**
 * The knowledge plugin's manifest: one home for the facts, rules and
 * lessons of ad production (namespace `knowledge`) and the global Knowledge
 * tab. Its store and commands arrive in a later step; everything declared
 * here is REGISTERED from activate(ctx).
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "knowledge",
  namespace: "knowledge",
  name: "Knowledge",
  description: "One home for the facts, rules and lessons of ad production, each with its scope and what enforces it.",
  version: "0.1.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "knowledge", title: "Knowledge", order: 25, scope: "global", icon: "Knowledge" }],
    docs: { entry: "docs/index.md", title: "Knowledge" },
  },
};
