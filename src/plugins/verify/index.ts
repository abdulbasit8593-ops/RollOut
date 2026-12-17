/**
 * Activation of the verify plugin (namespace `check`): the check.* commands
 * over ONE repository on `broll-verify` (opened lazily, on first use —
 * activation touches no IndexedDB, no Tauri and no worker). The real worker
 * jobs are loaded lazily too (io.ts); without them every check answers
 * NOT_CHECKED with the reason.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { VERIFY_DB, VERIFY_DB_SCHEMA, createVerifyRepo } from "./repo";
import { registerCheckCommands } from "./commands";
import { workerIO } from "./io";
import type { CheckIO } from "./checks";

/** The activation with the worker jobs injected (tests pass a fake CheckIO); `activate` uses the real worker. */
export const activateWith = (getIO: () => Promise<CheckIO>): Activate => (ctx) => {
  const repo = createVerifyRepo({
    open: () => ctx.databases.open(VERIFY_DB, VERIFY_DB_SCHEMA),
    warn: (text, detail) => ctx.log.warn(text, detail),
  });
  registerCheckCommands(ctx, repo, getIO);
  ctx.log.debug(`${manifest.contributes.commands!.length} check commands registered (the check store opens on first use)`);
  return () => {};
};

export const activate: Activate = activateWith(workerIO);

export { manifest };
