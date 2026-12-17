/**
 * Activation of the replay plugin (namespace `replay`): nothing to register
 * yet — its settings come from the manifest (the host registers them before
 * activation). The provider and the replay.* commands arrive in a later
 * step; it is registered after the existing provider, so that one stays the
 * active one.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";

export const activate: Activate = (ctx) => {
  ctx.log.debug("Replay plugin active (the provider arrives in a later step)");
  return () => {};
};

export { manifest };
