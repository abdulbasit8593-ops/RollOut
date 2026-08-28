/**
 * The one-liner UI files use: dispatch a command and toast the short message
 * when it fails (the Terminal already has the detail).
 */
import { dispatch } from "../kernel/commands/bus";
import type { CommandResult } from "../kernel/protocol/commands";
import { useApp } from "../state/appStore";

export async function run(name: string, params?: unknown): Promise<CommandResult> {
  const r = await dispatch(name, params, { source: "ui" });
  if (!r.ok) useApp.getState().toast(r.error.message);
  return r;
}
