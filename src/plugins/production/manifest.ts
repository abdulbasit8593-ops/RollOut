/**
 * The production plugin's manifest: the plan of record of every ad
 * (namespace `plan`), the project-scoped Storyboard tab, the plan.*
 * commands, and its docs. Everything declared here is REGISTERED from
 * activate(ctx). A new plan.* concern appends its command names here.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "production",
  namespace: "plan",
  name: "Production",
  description: "The plan of record of every ad: script, slots, parts and takes, with picks, approvals and notes.",
  version: "0.1.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "storyboard", title: "Storyboard", order: 12, scope: "project", icon: "Storyboard" }],
    // the cards the plan drew (data.planId) say why they look the way they do (ui/ChainSection.tsx)
    inspectorSections: [{ id: "plan-chain", tab: "details", title: "From the plan", order: 2 }],
    commands: ["plan.list", "plan.get", "plan.playbooks", "plan.create", "plan.archive", "plan.importKit", "plan.importKitProject", "plan.importKitsBatch", "plan.approve", "plan.pick", "plan.redo", "plan.clearMark", "plan.setTrust", "plan.requestGate", "plan.passGate", "plan.confirmScript", "plan.stage", "plan.briefing", "plan.propose", "plan.validate", "plan.patch", "plan.generate", "plan.runChecks", "plan.cut", "plan.buildCanvas", "plan.showTake", "plan.takeChain", "plan.addNote", "plan.answerNote", "plan.closeNote", "plan.notes", "plan.setBrief", "plan.brief", "plan.addRefAd", "plan.refAds", "plan.setRefAd", "plan.claim", "plan.release", "plan.claims", "plan.repair", "plan.markReferenceFaulty", "plan.clearReferenceFault", "plan.takesFromReference"],
    docs: { entry: "docs/index.md", title: "Production" },
  },
};
