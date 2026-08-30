/**
 * The Terminal plugin (Phase 7, P7.5.4): the right-docked log panel as a
 * `canvas-right` PANEL contribution (not a tab — it is a flex sibling of the
 * canvas), a per-plugin channel filter, and the toggle/clear/channel commands.
 * The log SERVICE itself (`log`, `term`, `useTerminal`, the command.failed
 * narration) lives in store.ts and is module-evaluated: it narrates even when
 * this plugin is disabled — a switched-off panel must never silence the log.
 */
import type { PluginManifest } from "../../kernel/protocol/manifests";

export const manifest: PluginManifest = {
  id: "terminal",
  namespace: "terminal",
  name: "Terminal",
  version: "1.0.0",
  apiVersion: 1,
  contributes: {
    commands: ["terminal.toggle", "terminal.clear", "terminal.setChannel"],
    docs: { entry: "docs/index.md", title: "Terminal" },
  },
};
