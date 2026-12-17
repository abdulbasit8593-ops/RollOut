/**
 * Activation of the knowledge plugin (namespace `knowledge`): today only the
 * global Knowledge tab, so the tab exists in its place. The record store
 * (`broll-knowledge`), the knowledge.* commands and the real tab body arrive
 * in a later step — through this same activate, never at module evaluation.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { KnowledgePlaceholder } from "./ui/KnowledgePlaceholder";

export const activate: Activate = (ctx) => {
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: KnowledgePlaceholder });
  ctx.log.debug("Knowledge tab registered (the record store arrives in a later step)");
};

export { manifest };
