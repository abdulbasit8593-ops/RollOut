/**
 * Installed-plugin management as commands (Phase 8, P8.2, K17). Reading the
 * roster is agent-visible; consenting, enabling, installing, uninstalling and
 * reloading are HUMAN decisions — those handlers refuse any dispatch whose
 * source is not the UI (for a program a confirm word is a lookup, not a
 * decision — the Phase 7 rule). The service itself is imported LAZILY inside
 * the handlers so registering the commands stays side-effect free.
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { reg } from "../define";

// dispatch() defaults source to "ui" (bus.ts); today's only OTHER sources are "keyboard" and "plugin",
// and no agent dispatcher exists in src — the Phase 10 gateway MUST stamp its own source for this guard to hold.
const uiOnly = (source: string, what: string): void => {
  if (source !== "ui") {
    throw new KernelError("REJECTED", `${what} is a human decision.`, "Only the Settings tab may do this — an installed plugin is arbitrary code with full disk access (C23).");
  }
};

const svc = async () => (await import("../../plugins/installedWiring")).installedPlugins;
const hostStatus = async (id: string) => {
  const { pluginHost } = await import("../../plugins/hostWiring");
  return pluginHost.list().find((p) => p.manifest.id === id)?.status ?? "registered";
};
/** An INSTALLED plugin persists through the installed service; a bundled CORE one through the kernel switch (FP1-1 smoke fix — the spec's disable→placeholder→re-enable needs a UI door). */
const setEnabledAnywhere = async (id: string, enabled: boolean): Promise<void> => {
  const installed = await svc();
  if (installed.list().some((p) => p.id === id)) return installed.setEnabled(id, enabled);
  const { corePluginSwitch } = await import("../../plugins/hostWiring");
  return corePluginSwitch.setEnabled(id, enabled);
};

const ErrorShape = z.object({ code: z.string(), message: z.string(), detail: z.string().optional() });

const InstalledRow = z.object({
  id: z.string(),
  name: z.string().optional().describe("from the manifest (absent when the folder is broken)"),
  version: z.string().optional(),
  author: z.string().optional().describe("shown on the consent screen"),
  description: z.string().optional(),
  dir: z.string().describe("the folder on disk"),
  enabled: z.boolean(),
  status: z.string().describe("host status (registered, activating, active, failed, disabled) or broken when the folder did not load"),
  needsConsent: z.boolean().describe("this version was neither accepted nor declined — the consent screen is due"),
  declined: z.boolean(),
  problem: ErrorShape.optional().describe("why the folder did not load"),
  error: ErrorShape.optional().describe("the activation error when status is failed"),
  contributions: z
    .object({
      tabs: z.array(z.object({ id: z.string(), title: z.string() })),
      nodeTypes: z.array(z.object({ id: z.string(), name: z.string() })),
      themes: z.array(z.object({ id: z.string(), name: z.string() })),
      settings: z.array(z.object({ key: z.string(), label: z.string(), secret: z.boolean() })),
      commands: z.array(z.string()),
      docs: z.boolean(),
    })
    .optional()
    .describe("exactly what the manifest declares — the consent screen lists this"),
});

export function registerPluginsCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "plugins.list",
      risk: "read",
      title: "List installed plugins",
      description: "Every plugin installed under <appData>/plugins with its consent state, host status and declared contributions; `available` says whether this build can install at all (desktop only).",
      params: z.object({}),
      result: z.object({ available: z.boolean(), plugins: z.array(InstalledRow) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async () => {
      const installed = await svc();
      const { pluginHost } = await import("../../plugins/hostWiring");
      return {
        available: installed.available(),
        plugins: installed.list().map((p) => {
          const host = pluginHost.list().find((x) => x.manifest.id === p.id);
          const c = p.manifest?.contributes;
          return {
            id: p.id,
            name: p.manifest?.name,
            version: p.manifest?.version,
            author: p.manifest?.author,
            description: p.manifest?.description,
            dir: p.dir,
            enabled: p.record?.enabled ?? false,
            status: p.problem ? "broken" : (host?.status ?? "registered"),
            needsConsent: p.needsConsent,
            declined: p.declined,
            ...(p.problem ? { problem: p.problem } : {}),
            ...(host?.error ? { error: host.error } : {}),
            ...(p.manifest
              ? {
                  contributions: {
                    tabs: (c?.tabs ?? []).map((t) => ({ id: t.id, title: t.title })),
                    nodeTypes: (c?.nodeTypes ?? []).map((n) => ({ id: n.id, name: n.name })),
                    themes: (c?.themes ?? []).map((t) => ({ id: t.id, name: t.name })),
                    settings: (c?.settings ?? []).map((s) => ({ key: s.key, label: s.label, secret: s.type === "secret" })),
                    commands: c?.commands ?? [],
                    docs: c?.docs !== undefined,
                  },
                }
              : {}),
          };
        }),
      };
    },
  );

  reg(
    bus,
    {
      name: "plugins.consent",
      risk: "change",
      title: "Answer a plugin's consent screen",
      description: "Accept (enable + activate) or decline (keep it listed, inert) a newly installed plugin version. UI only: enabling arbitrary code is a human decision.",
      params: z.object({ id: z.string().describe("the plugin id"), accept: z.boolean().describe("true = Enable, false = Not now") }),
      result: z.object({ enabled: z.boolean() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ id, accept }, cctx) => {
      uiOnly(cctx.source, "Consenting to a plugin");
      await (await svc()).consent(id, accept);
      return { enabled: accept };
    },
  );

  reg(
    bus,
    {
      name: "plugins.enable",
      risk: "change",
      title: "Enable a plugin",
      description: "Switch a consented installed plugin — or a switched-off core plugin — on (persists; it activates now). UI only. An unconsented installed version is refused — the consent screen comes first.",
      params: z.object({ id: z.string().describe("the plugin id") }),
      result: z.object({ status: z.string() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ id }, cctx) => {
      uiOnly(cctx.source, "Enabling a plugin");
      await setEnabledAnywhere(id, true);
      return { status: await hostStatus(id) };
    },
  );

  reg(
    bus,
    {
      name: "plugins.disable",
      risk: "change",
      title: "Disable a plugin",
      description: "Switch an installed plugin, or a bundled core plugin (the Settings plugin itself excepted), off (persists; its tabs, commands and themes disappear now and its node types render as placeholders — I20). UI only.",
      params: z.object({ id: z.string().describe("the plugin id") }),
      result: z.object({ status: z.string() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ id }, cctx) => {
      uiOnly(cctx.source, "Disabling a plugin");
      await setEnabledAnywhere(id, false);
      return { status: await hostStatus(id) };
    },
  );

  reg(
    bus,
    {
      name: "plugins.install",
      risk: "change",
      title: "Install a plugin",
      description: "Install a plugin from a folder or a .zip the user picked (zip-slip guarded, size-capped). The destination folder is named by the manifest id. UI only; a NEW version — or changed code under the same version — goes through consent before it runs.",
      params: z.object({ path: z.string().describe("the picked folder or .zip"), replace: z.boolean().optional().describe("overwrite an already-installed id (an upgrade re-asks consent when the version changed)") }),
      result: z.object({ id: z.string(), version: z.string(), replaced: z.boolean() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ path, replace }, cctx) => {
      uiOnly(cctx.source, "Installing a plugin");
      return (await svc()).install(path, { replace });
    },
  );

  reg(
    bus,
    {
      name: "plugins.uninstall",
      risk: "change",
      title: "Uninstall a plugin",
      description: "Deactivate, forget the plugin and its stored settings, then delete its folder (or tombstone it when removal is not granted). Its secrets go only when forgetSecrets is true. UI only; confirm must be the plugin id.",
      params: z.object({
        id: z.string().describe("the plugin id"),
        confirm: z.string().describe("type the plugin id to confirm — deleting is not undoable"),
        forgetSecrets: z.boolean().describe("also delete its stored secrets"),
      }),
      result: z.object({ removed: z.boolean().describe("false = tombstoned, the folder stays"), dir: z.string() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ id, confirm, forgetSecrets }, cctx) => {
      uiOnly(cctx.source, "Uninstalling a plugin");
      if (confirm !== id) throw new KernelError("REJECTED", "The confirm text must be the plugin id.", `Type "${id}" to uninstall it.`);
      const result = await (await svc()).uninstall(id, { forgetSecrets });
      // if the remembered theme belonged to the uninstalled plugin, the registry already restored the
      // default paint — persist that so the next boot does not look for a theme that no longer exists
      const { getTheme } = await import("../../kernel/registry/themes");
      const { settingsService } = await import("../../kernel/services/settings");
      const stored = settingsService.get<string>("kernel", "theme");
      if (stored && stored !== "default" && !getTheme(stored)) await settingsService.set("kernel", "theme", "default");
      return result;
    },
  );

  reg(
    bus,
    {
      name: "plugins.reload",
      risk: "change",
      title: "Reload an installed plugin (dev)",
      description: "Deactivate, re-read the folder and import a FRESH copy of the bundle — the author's fast loop. The old module instance just goes unreferenced (ES modules cannot be unloaded). UI only.",
      params: z.object({ id: z.string().describe("the plugin id") }),
      result: z.object({ status: z.string() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ id }, cctx) => {
      uiOnly(cctx.source, "Reloading a plugin");
      await (await svc()).reload(id);
      return { status: await hostStatus(id) };
    },
  );
}
