/**
 * The Prompts plugin (Phase 7, P7.5.2) — the prompt library: a global tab, the
 * picker generators and documents open (an overlay, mounted once), and four
 * commands. Its images live in the shared blob store under the legacy
 * `promptimg:` prefix the host allow-lists for it.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "prompts",
  namespace: "prompts",
  name: "Prompts",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    tabs: [{ id: "prompts", title: "Prompts", order: 10, scope: "global", icon: "BookOpen" }],
    commands: ["prompts.sendImageToCanvas", "prompts.pickForGenerator", "prompts.openPicker", "prompts.closePicker"],
    docs: { entry: "docs/index.md", title: "Prompts" },
  },
};
