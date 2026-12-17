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
  description: "One home for the facts, rules and lessons of ad production, each with its scope and what enforces it; brand packs with product truth; the lesson loop; rule conflicts; packs and skill files.",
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
      "knowledge.brands",
      "knowledge.brand",
      "knowledge.setBrand",
      "knowledge.addProduct",
      "knowledge.addFact",
      "knowledge.confirmFact",
      "knowledge.productTruth",
      "knowledge.accountsFor",
      "knowledge.brandOfAccount",
      "knowledge.proposeFrom",
      "knowledge.noteFired",
      "knowledge.conflicts",
      "knowledge.settle",
      "knowledge.exportPack",
      "knowledge.importPack",
      "knowledge.exportSkill",
    ],
    docs: { entry: "docs/index.md", title: "Knowledge" },
  },
};
