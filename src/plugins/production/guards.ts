/**
 * The production plugin's command guards. A PERSON-ONLY command is a
 * person's decision in the app: it is registered `agentVisible: false` AND
 * its handler calls `personOnly` first — the gateway already hides it, the
 * guard also refuses a plugin, a recipe or a script that dispatches it.
 */
import type { CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";

/** Only a dispatch from the app's UI or keyboard passes; every other source is REJECTED ("Only a person can <what> in the app."). */
export function personOnly(source: CommandSource, what: string): void {
  if (source !== "ui" && source !== "keyboard") {
    throw new KernelError("REJECTED", `Only a person can ${what} in the app.`, "This is a person's decision: an agent may read the plan (plan.list, plan.get) and propose changes, never make this one.");
  }
}
