/**
 * Activation of the verify plugin (namespace `check`): nothing to register
 * yet. The checks, their store (`broll-verify`) and the check.* commands
 * arrive in a later step — through this same activate, never at module
 * evaluation.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";

export const activate: Activate = (ctx) => {
  ctx.log.debug("Verify plugin active (the checks arrive in a later step)");
  return () => {};
};

export { manifest };
