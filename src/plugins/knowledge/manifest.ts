/**
 * The knowledge plugin's manifest: one home for the facts, rules and
 * lessons of ad production (namespace `knowledge`), the global Knowledge tab
 * and the knowledge.* commands. Everything declared here is REGISTERED from
 * activate(ctx).
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "knowledge",
  namespace: "knowledge",
  name: "Knowledge",
  description: "One home for the facts, rules and lessons of ad production, each with its scope and what enforces it.",
  version: "0.2.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "knowledge", title: "Knowledge", order: 25, scope: "global", icon: "Knowledge" }],
    commands: [
      "knowledge.list",
      "knowledge.get",
      "knowledge.stats",
      "knowledge.import",
      "knowledge.propose",
      "knowledge.accept",
      "knowledge.drop",
      "knowledge.update",
      "knowledge.rulesFor",
      "knowledge.ruleKinds",
    ],
    docs: { entry: "docs/index.md", title: "Knowledge" },
  },
};
