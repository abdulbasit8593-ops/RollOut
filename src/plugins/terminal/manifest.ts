/**
 * The Terminal plugin (Phase 7, P7.5.4; FP3-2): the log DRAWER as a
 * `shell-bottom` PANEL contribution (a bottom drawer on every tab, above the
 * shell bar), the level / topic / channel / search filters as commands, and
 * `terminal.read` for agents.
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
    commands: ["terminal.toggle", "terminal.clear", "terminal.setChannel", "terminal.setLevel", "terminal.setTopic", "terminal.setQuery", "terminal.resetFilters", "terminal.read"],
    docs: { entry: "docs/index.md", title: "Terminal" },
  },
};
