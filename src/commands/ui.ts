/**
 * The one-liner UI files use: dispatch a command and toast the short message
 * when it fails (the Terminal already has the detail).
 */
import { commandBus } from "../kernel/commands/bus";
import { dispatch } from "../kernel/commands/bus";
import type { CommandResult } from "../kernel/protocol/commands";
import { useApp } from "../state/appStore";

export async function run(name: string, params?: unknown): Promise<CommandResult> {
  const r = await dispatch(name, params, { source: "ui" });
  if (!r.ok) useApp.getState().toast(r.error.message);
  return r;
}

/** a command's human title, for menus that offer a plugin's command without spelling its words in core (I15) */
export function commandTitle(name: string): string {
  return commandBus.getSpec(name)?.title ?? name;
}

/** Feature detection for plugin-provided commands: a button that dispatches one renders only when it exists (Phase 7). */
export function hasCommand(name: string): boolean {
  return commandBus.getSpec(name) !== undefined;
}
