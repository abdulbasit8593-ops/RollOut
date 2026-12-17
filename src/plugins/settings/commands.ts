/**
 * The Settings plugin's commands. The factory reset used to be an inline
 * onClick (no action-log entry, no way for a test to reach it); now it is a
 * command with a confirm word the UI supplies after its two dialogs. Secrets
 * are NOT part of it — they have their own command and their own confirm.
 */
import { z } from "zod";
import type { PluginContext } from "../../kernel/plugins/context";
import { KernelError } from "../../kernel/protocol/errors";
import { commandBus } from "../../kernel/commands/bus";
import { runRegistry } from "../../kernel/runs/runRegistry";
import { deleteAllDatabases } from "../../kernel/services/databases";
import { settingsService } from "../../kernel/services/settings";
import { createMemoryLedgerPersistence, ledger } from "../../kernel/spend/ledger";

export const RESET_WORD = "RESET";
export const FORGET_WORD = "FORGET";

const PluginRow = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  status: z.enum(["registered", "activating", "active", "failed", "disabled"]),
  trust: z.enum(["core", "trusted"]),
  origin: z.enum(["bundled", "appData"]),
  enabled: z.boolean(),
  error: z.object({ code: z.string(), message: z.string(), detail: z.string().optional() }).optional().describe("why activation failed"),
  contributes: z.object({ tabs: z.number(), commands: z.number(), nodeTypes: z.number(), settings: z.number(), themes: z.number() }),
});

export function registerSettingsPluginCommands(ctx: PluginContext): void {
  ctx.commands.register(
    {
      name: "factoryReset",
      risk: "change",
      title: "Factory reset",
      description: "Wipe EVERY project, canvas, document, the whole library, the prompts, every preference (bcv:* keys), the action log, run history and the settings store. Secrets are NOT touched (settings.clearSecrets). The confirm word must be RESET.",
      params: z.object({ confirm: z.string().describe(`must be "${RESET_WORD}"`) }),
      result: z.object({ deleted: z.array(z.string()), blocked: z.array(z.string()), failed: z.array(z.string()) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ confirm }) => {
      if (confirm !== RESET_WORD) throw new KernelError("BAD_PARAMS", `The confirm word is not "${RESET_WORD}".`, "The Settings tab asks twice, then sends the word; nothing is deleted otherwise.");
      if (typeof localStorage !== "undefined") {
        const keys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith("bcv:")) keys.push(k);
        }
        for (const k of keys) localStorage.removeItem(k);
      }
      commandBus.actionLog.clear();
      runRegistry.reset();
      // Phase 12 review: quiesce the history writer BEFORE the delete — its
      // enqueued writes would re-open the kernel database mid-delete (a
      // "blocked" report), and this very command's success entry lands AFTER
      // this handler, which would flush 500 ms later into a freshly recreated
      // database. stop() is permanent for the session; the Danger Zone reloads
      // the app right after.
      try {
        const { history } = await import("../../state/historyWiring");
        await history.flush();
        history.stop();
      } catch {
        /* history down must not block a reset */
      }
      // the money ledger the same way: its queued lines land first, then it writes to memory until the reload
      await ledger.flush();
      ledger.persistTo(createMemoryLedgerPersistence());
      await settingsService.clearAll({ secrets: false });
      // the ONE list of databases (kernel/services/databases.ts) — connections are closed first, and
      // "blocked" is reported instead of being mistaken for done (Phase 5, G5). In the browser build the
      // secrets live in the kernel database too, so they are written back after the delete (review round).
      return settingsService.withSecretsPreserved(() => deleteAllDatabases());
    },
  );

  ctx.commands.register(
    {
      name: "clearSecrets",
      risk: "change",
      title: "Forget every secret",
      description: "Delete every stored secret of every plugin (API keys, tokens). Separate from the factory reset on purpose; the confirm word must be FORGET.",
      params: z.object({ confirm: z.string().describe(`must be "${FORGET_WORD}"`) }),
      result: z.object({ ok: z.literal(true) }),
      undo: "none",
      availableWhen: "always",
      agentVisible: false,
    },
    async ({ confirm }) => {
      if (confirm !== FORGET_WORD) throw new KernelError("BAD_PARAMS", `The confirm word is not "${FORGET_WORD}".`, "Nothing was deleted.");
      await settingsService.clearAll({ secrets: true });
      return { ok: true as const };
    },
  );

  ctx.commands.register(
    {
      name: "listPlugins",
      risk: "read",
      title: "List plugins",
      description: "Every registered plugin with its status (active, failed with the error, disabled), provenance and what it contributes — what the Settings → Plugins card shows.",
      params: z.object({}),
      result: z.array(PluginRow),
      undo: "none",
      availableWhen: "always",
      agentVisible: true,
    },
    () =>
      ctx.plugins.list().map((p) => ({
        id: p.manifest.id,
        name: p.manifest.name,
        version: p.manifest.version,
        status: p.status,
        trust: p.trust,
        origin: p.origin,
        enabled: p.enabled,
        ...(p.error ? { error: p.error } : {}),
        contributes: {
          tabs: p.manifest.contributes.tabs?.length ?? 0,
          commands: p.manifest.contributes.commands?.length ?? 0,
          nodeTypes: p.manifest.contributes.nodeTypes?.length ?? 0,
          settings: p.manifest.contributes.settings?.length ?? 0,
          themes: p.manifest.contributes.themes?.length ?? 0,
        },
      })),
  );
}
