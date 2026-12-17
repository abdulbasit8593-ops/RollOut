/**
 * Settings and secrets commands (Phase 7, P7.2). Agents may read the specs
 * and non-secret values and set non-secrets; secrets are set only by the UI
 * (`secrets.set` is not agent-visible, and its value is masked in the action
 * log because the parameter is named `secret` — C30).
 */
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { settingsService } from "../../kernel/services/settings";
import { reg } from "../define";
import { SettingsDescriptionSchema } from "../schemas";

const Target = { pluginId: z.string().describe("the plugin id (kernel for the app's own settings)"), key: z.string().describe("the setting key from its manifest") };

export function registerSettingsCommands(bus: CommandBus): void {
  reg(
    bus,
    {
      name: "settings.describe",
      risk: "read",
      title: "Describe settings",
      description: "Every declared setting of one plugin (or all): the spec the form is built from, the current non-secret values, and for each secret only whether it is set.",
      params: z.object({ pluginId: z.string().optional().describe("one plugin, or every plugin when omitted") }),
      result: SettingsDescriptionSchema,
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ pluginId }) => settingsService.describe(pluginId),
  );

  reg(
    bus,
    {
      name: "settings.get",
      risk: "read",
      title: "Read a setting",
      description: "The effective value of one non-secret setting (stored, else its default). For a secret it answers only { set: true|false } — the value never leaves the store.",
      params: z.object(Target),
      result: z.object({ value: z.unknown().optional().describe("the value (absent for a secret)"), set: z.boolean().describe("whether a value is stored (secrets) or effective") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ pluginId, key }) => {
      const spec = settingsService.specOf(pluginId, key);
      if (!spec) throw new KernelError("NOT_FOUND", `No setting "${key}" for plugin "${pluginId}".`, "settings.describe lists every setting.");
      if (spec.type === "secret") return { set: settingsService.has(pluginId, key) };
      return { value: settingsService.get(pluginId, key), set: settingsService.has(pluginId, key) };
    },
  );

  reg(
    bus,
    {
      name: "settings.set",
      risk: "change",
      title: "Change a setting",
      description: "Set one non-secret setting (string, number, boolean or an enum option — validated against its spec). Secrets are refused here: the Settings tab sets them with secrets.set.",
      params: z.object({
        ...Target,
        value: z.union([z.string(), z.number(), z.boolean()]).describe("the new value"),
        confirm: z.string().optional().describe("the typed confirm word a dangerous setting demands for its dangerous value (settings.describe shows it)"),
      }),
      result: z.object({ ok: z.literal(true) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    async ({ pluginId, key, value, confirm }, cctx) => {
      const spec = settingsService.specOf(pluginId, key);
      if (spec?.type === "secret") throw new KernelError("REJECTED", `"${spec.label}" is a secret.`, "Secrets are set from the Settings tab (secrets.set), never by an agent.");
      // a dangerous value (money paths, C15) is a HUMAN decision: only the Settings tab (source ui) may set it — the typed word alone is a lookup for an agent
      if (spec?.dangerous && value === spec.dangerous.when && cctx.source !== "ui") {
        throw new KernelError("REJECTED", `"${spec.label}" can only be set to ${JSON.stringify(value)} from the Settings tab.`, `${spec.dangerous.warning} Agents and plugins cannot make this choice.`);
      }
      await settingsService.set(pluginId, key, value, { confirm });
      return { ok: true as const };
    },
  );

  reg(
    bus,
    {
      name: "secrets.set",
      risk: "change",
      title: "Store a secret",
      description: "Store a secret setting (API key, token). The value goes to the OS keychain (or the unencrypted dev fallback) and is masked in the action log.",
      params: z.object({ ...Target, secret: z.string().min(1).describe("the secret value (masked everywhere)") }),
      result: z.object({ ok: z.literal(true), secure: z.boolean().describe("true when the OS keychain holds it") }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ pluginId, key, secret }) => {
      const spec = settingsService.specOf(pluginId, key);
      if (!spec) throw new KernelError("NOT_FOUND", `No setting "${key}" for plugin "${pluginId}".`);
      if (spec.type !== "secret") throw new KernelError("REJECTED", `"${spec.label}" is not a secret.`, "Use settings.set for ordinary values.");
      await settingsService.set(pluginId, key, secret);
      return { ok: true as const, secure: settingsService.isSecure() };
    },
  );

  reg(
    bus,
    {
      name: "secrets.clear",
      risk: "change",
      title: "Forget a secret",
      description: "Delete one stored secret; the plugin sees CONFIG_MISSING until it is set again.",
      params: z.object(Target),
      result: z.object({ ok: z.literal(true) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ pluginId, key }) => {
      const spec = settingsService.specOf(pluginId, key);
      if (!spec || spec.type !== "secret") throw new KernelError("NOT_FOUND", `No secret "${key}" for plugin "${pluginId}".`);
      await settingsService.clearSecret(pluginId, key);
      return { ok: true as const };
    },
  );

  reg(
    bus,
    {
      name: "secrets.has",
      risk: "read",
      title: "Is a secret set?",
      description: "Whether a secret setting has a stored value (never the value itself), and whether the store is the OS keychain.",
      params: z.object(Target),
      result: z.object({ set: z.boolean(), secure: z.boolean() }),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    ({ pluginId, key }) => ({ set: settingsService.has(pluginId, key), secure: settingsService.isSecure() }),
  );
}
