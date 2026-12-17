/**
 * Switching CORE plugins off from Settings (FP1-1 smoke fix). Installed
 * plugins always had a toggle (the installed service persists their record);
 * bundled ones only had the code-level `DISABLED_CORE_PLUGINS` set, so the
 * spec's "disable google-flow-nodes → placeholders → re-enable" could not be
 * done from the UI at all. The choice persists in the kernel setting
 * `disabledCorePlugins` (a comma-separated id list) and is applied at boot
 * BEFORE activation — a switched-off plugin registers (Settings still shows
 * it, with its settings form) but never activates. The Settings plugin itself
 * is ESSENTIAL: switching it off would remove the only place to switch
 * anything back on.
 */
import { KernelError } from "../kernel/protocol/errors";
import type { PluginHost } from "../kernel/plugins/host";

export const ESSENTIAL_CORE_PLUGINS: ReadonlySet<string> = new Set(["settings"]);
export const DISABLED_CORE_PLUGINS_KEY = "disabledCorePlugins";

/** The marker: ids already retired once (a comma list). It is what lets a person switch a retired plugin back on for good. */
export const RETIRED_MARKER_KEY = "retiredCorePlugins";
/** Core plugins switched off ONCE by default (the tab plan: Prompts). Their data is never touched; Settings → Plugins switches them back on. */
export const RETIRED_CORE_PLUGINS: readonly string[] = ["prompts"];

export interface CoreSwitchDeps {
  host: Pick<PluginHost, "list" | "setEnabled">;
  settings: {
    get<T>(pluginId: string, key: string): T | undefined;
    set(pluginId: string, key: string, value: unknown): Promise<void>;
  };
  /** ids to retire once (default RETIRED_CORE_PLUGINS) */
  retired?: readonly string[];
}

export interface CorePluginSwitch {
  /** the persisted set of switched-off core plugin ids */
  stored(): Set<string>;
  /** boot: flip every stored id to disabled BEFORE activateAll — a registered, not-yet-active entry just changes status */
  applyStored(): Promise<void>;
  /** the Settings toggle: flips the host entry and persists the choice (installed plugins are the installed service's business) */
  setEnabled(id: string, enabled: boolean): Promise<void>;
}

export function createCorePluginSwitch(deps: CoreSwitchDeps): CorePluginSwitch {
  const stored = (): Set<string> => {
    const raw = deps.settings.get<string>("kernel", DISABLED_CORE_PLUGINS_KEY);
    return new Set(
      (typeof raw === "string" ? raw : "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  };
  const bundled = (id: string) => deps.host.list().find((p) => p.manifest.id === id && p.origin === "bundled");
  return {
    stored,
    async applyStored() {
      // the one-time retirement: an id that ships and was never retired before goes into the disabled list and the marker
      const marker = new Set(
        String(deps.settings.get<string>("kernel", RETIRED_MARKER_KEY) ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      );
      const fresh = (deps.retired ?? RETIRED_CORE_PLUGINS).filter((id) => !marker.has(id) && bundled(id) && !ESSENTIAL_CORE_PLUGINS.has(id));
      if (fresh.length) {
        const next = stored();
        for (const id of fresh) {
          next.add(id);
          marker.add(id);
        }
        await deps.settings.set("kernel", DISABLED_CORE_PLUGINS_KEY, [...next].sort().join(","));
        await deps.settings.set("kernel", RETIRED_MARKER_KEY, [...marker].sort().join(","));
      }
      for (const id of stored()) {
        // a stale id (a plugin that no longer ships) or the essential one is simply ignored
        if (!bundled(id) || ESSENTIAL_CORE_PLUGINS.has(id)) continue;
        await deps.host.setEnabled(id, false);
      }
    },
    async setEnabled(id, enabled) {
      const p = bundled(id);
      if (!p) {
        const ids = deps.host.list().filter((x) => x.origin === "bundled").map((x) => x.manifest.id);
        throw new KernelError("NOT_FOUND", `No core plugin "${id}".`, `Core plugins: ${ids.join(", ") || "none"}.`);
      }
      if (!enabled && ESSENTIAL_CORE_PLUGINS.has(id)) {
        throw new KernelError("REJECTED", `"${p.manifest.name}" cannot be switched off.`, "It is the Settings tab itself — the only place a plugin can be switched back on.");
      }
      await deps.host.setEnabled(id, enabled);
      const next = stored();
      if (enabled) next.delete(id);
      else next.add(id);
      await deps.settings.set("kernel", DISABLED_CORE_PLUGINS_KEY, [...next].sort().join(","));
    },
  };
}
