/**
 * Registers every core command on a bus and installs the app-side hooks.
 * Called once at boot (BrollCanvasApp) and by tests on fresh buses.
 * keymap.ts must never import this file: it pulls the whole app.
 */
import { commandBus, type CommandBus } from "../kernel/commands/bus";
import { installBusHooks } from "./hooks";
import { registerCanvasCommands } from "./defs/canvas";
import { registerGenCommands } from "./defs/gen";
import { registerWorkspaceCommands } from "./defs/workspace";
import { registerProjectCommands } from "./defs/project";
import { registerViewCommands } from "./defs/view";
import { registerBridgeCommands } from "./defs/bridges";
import { registerQueryCommands } from "./defs/queries";
import { registerRunCommands } from "./defs/run";
import { registerNodeCommands } from "./defs/nodes";
import { registerSettingsCommands } from "./defs/settings";
import { registerThemeCommands } from "./defs/theme";
import { registerEngineCommands } from "./defs/engine";
import { registerPluginsCommands } from "./defs/plugins";
import { registerRecipesCommands } from "./defs/recipes";
import { registerWorkerCommands } from "./defs/worker";
import { registerInspectorCommands } from "./defs/inspector";
import { registerAdjustCommands } from "./defs/adjust";
import { registerSidebarCommands } from "./defs/sidebar";
import { registerNavCommands } from "./defs/nav";
import { registerDocsCommands } from "./defs/docs";
import { registerHistoryCommands } from "./defs/history";
import { registerDebugCommands } from "./defs/debug";
import { registerSpendCommands } from "./defs/spend";

const done = new WeakSet<CommandBus>();

/** Idempotent per bus (StrictMode double-invokes effects — C2). */
export function registerCoreCommands(bus: CommandBus = commandBus): void {
  if (done.has(bus)) return;
  done.add(bus);
  installBusHooks(bus);
  registerCanvasCommands(bus);
  registerGenCommands(bus);
  registerWorkspaceCommands(bus);
  registerProjectCommands(bus);
  registerViewCommands(bus);
  registerBridgeCommands(bus);
  registerQueryCommands(bus);
  registerRunCommands(bus);
  registerNodeCommands(bus);
  registerSettingsCommands(bus);
  registerThemeCommands(bus);
  registerEngineCommands(bus);
  registerPluginsCommands(bus);
  registerRecipesCommands(bus);
  registerWorkerCommands(bus);
  registerInspectorCommands(bus); // FP1-2
  registerAdjustCommands(bus); // FP1-3
  registerSidebarCommands(bus); // FP1-4
  registerNavCommands(bus); // FP1-4
  registerDocsCommands(bus); // FP2-2
  registerHistoryCommands(bus); // FP2-4
  registerDebugCommands(bus); // 2026-09-18: the HUD
  registerSpendCommands(bus); // the harness's spend gate: a person's approvals (spend.approve / list / revoke)
}
