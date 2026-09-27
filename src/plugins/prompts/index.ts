/**
 * Activation of the Prompts plugin: the tab, the picker overlay (ONE mount at
 * the app shell — the Documents tab used to mount its own), the four commands
 * through ctx.commands, the picker's key modal (ctx.surfaces), and the ctx
 * handed to the store for toasts, blobs and
 * dispatches. Deactivate forgets the ctx; the host removes everything else.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { registerPromptsCommands } from "./commands";
import { configurePrompts } from "./store";
import { PromptsView } from "./PromptsView";
import { PromptPicker, armPickerModal } from "./PromptPicker";

export const activate: Activate = (ctx) => {
  configurePrompts(ctx);
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: PromptsView });
  ctx.ui.overlay("prompt-picker", PromptPicker);
  const disarmPicker = armPickerModal(ctx.surfaces); // the key router: the open picker owns Escape, nothing below it acts
  registerPromptsCommands(ctx);
  ctx.log.debug("Prompts tab, picker overlay and 4 commands registered");
  return () => {
    disarmPicker();
    configurePrompts(null);
  };
};

export { manifest };
