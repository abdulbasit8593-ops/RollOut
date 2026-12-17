/**
 * Activation of the replay plugin (namespace `replay`): it arms the replay
 * provider — registered `neverActive`, so the existing provider stays the
 * active one and only a plan that names `replay` uses it — and registers the
 * replay.* commands. Its three settings come from the manifest (the host
 * registers them before activation) and are read at every request, so a
 * change in Settings applies to the next one. Nothing is read from disk here:
 * the recorded kit is read on the first request or command.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { armReplayProvider, type ReplaySettings } from "./provider";
import { registerReplayCommands } from "./commands";

export const activate: Activate = (ctx) => {
  const number = (key: string, fallback: number): number => {
    const v = ctx.settings.get<unknown>(key);
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  const settings = (): ReplaySettings => {
    const path = ctx.settings.get<unknown>("sourcePath");
    return { sourcePath: typeof path === "string" ? path : "", creditsPerImage: number("creditsPerImage", 0), creditsPerVideo: number("creditsPerVideo", 10) };
  };
  const disarm = armReplayProvider({ settings });
  registerReplayCommands(ctx, settings);
  ctx.log.debug("Replay provider armed: only a plan that names it uses it; the existing provider stays the active one");
  return () => disarm();
};

export { manifest };
