/**
 * The Docs Hub plugin (Phase 8, P8.3) — the user's single documentation home:
 * the kernel handbook, every enabled plugin's docs, one search. Tab id is
 * `docs-hub` because `docs` belongs to the Documents tab.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "docs-hub",
  namespace: "docsHub",
  name: "Docs Hub",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "docs-hub", title: "Docs Hub", order: 35, scope: "global", icon: "BookMarked" }],
    commands: ["docsHub.search", "docsHub.open", "docsHub.reindex"],
    docs: { entry: "docs/index.md", title: "Docs Hub" },
  },
};
