/**
 * The knowledge plugin's person-only guard (the same idea as the production
 * plugin's): a PERSON-ONLY command is registered `agentVisible: false` AND its
 * handler calls `personOnly` first, so a plugin, a recipe or a script that
 * dispatches it is refused too.
 */
import type { CommandSource } from "../../kernel/protocol/commands";
import { KernelError } from "../../kernel/protocol/errors";

/** Only a dispatch from the app's UI or keyboard passes; every other source is REJECTED ("Only a person can <what> in the app."). */
export function personOnly(source: CommandSource, what: string): void {
  if (source !== "ui" && source !== "keyboard") {
    throw new KernelError("REJECTED", `Only a person can ${what} in the app.`, "This is a person's decision: an agent may read knowledge and propose records (knowledge.propose, knowledge.import), never accept, drop or change one.");
  }
}
