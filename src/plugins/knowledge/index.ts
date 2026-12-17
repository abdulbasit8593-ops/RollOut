/**
 * Activation of the knowledge plugin (namespace `knowledge`): the repository
 * over `broll-knowledge` (records, brand packs, counters — opened LAZILY on
 * the first command, activation never touches IndexedDB; every write of
 * records is followed by the conflict reconcile), the global Knowledge tab,
 * its key surface, the knowledge.* commands (records, brands and product
 * truth, the lesson loop, conflicts, packs), and the tab's refresh signal on
 * `knowledge.changed`.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { KNOWLEDGE_CHANGED, KNOWLEDGE_DB, KNOWLEDGE_DB_SCHEMA, createKnowledgeRepo } from "./repo";
import { registerKnowledgeCommands } from "./commands";
import { registerBrandCommands } from "./brands";
import { reconcileConflicts, registerConflictCommands } from "./conflicts";
import { registerLessonCommands } from "./lessons";
import { registerPackCommands } from "./packs";
import { STARTER_RULES } from "./starter";
import { armKnowledgeSurface } from "./surfaces";
import { KnowledgeView } from "./ui/KnowledgeView";
import { useKnowledgeUi } from "./ui/store";

export const activate: Activate = (ctx) => {
  const repo = createKnowledgeRepo({
    open: () => ctx.databases.open(KNOWLEDGE_DB, KNOWLEDGE_DB_SCHEMA),
    emit: (name, payload) => ctx.events.emit(name, payload),
    warn: (text, detail) => ctx.log.warn(text, detail),
    starter: STARTER_RULES,
    reconcile: reconcileConflicts,
  });
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: KnowledgeView });
  armKnowledgeSurface(ctx.surfaces, tab.id);
  registerKnowledgeCommands(ctx, repo);
  registerBrandCommands(ctx, repo);
  registerLessonCommands(ctx, repo);
  registerConflictCommands(ctx, repo);
  registerPackCommands(ctx, repo);
  ctx.events.on(KNOWLEDGE_CHANGED, () => useKnowledgeUi.getState().bump());
  ctx.log.debug(`Knowledge tab and ${manifest.contributes.commands!.length} knowledge commands registered (the record store opens on first use)`);
};

export { manifest };
