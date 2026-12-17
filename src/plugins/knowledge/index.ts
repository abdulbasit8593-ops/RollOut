/**
 * Activation of the knowledge plugin (namespace `knowledge`): the record
 * repository over `broll-knowledge` (opened LAZILY on the first command —
 * activation never touches IndexedDB), the global Knowledge tab, its key
 * surface, the knowledge.* commands, and the tab's refresh signal on
 * `knowledge.changed`.
 */
import type { Activate } from "../../kernel/plugins/context";
import { manifest } from "./manifest";
import { KNOWLEDGE_CHANGED, KNOWLEDGE_DB, KNOWLEDGE_DB_SCHEMA, createKnowledgeRepo } from "./repo";
import { registerKnowledgeCommands } from "./commands";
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
  });
  const tab = manifest.contributes.tabs![0];
  ctx.tabs.add({ ...tab, component: KnowledgeView });
  armKnowledgeSurface(ctx.surfaces, tab.id);
  registerKnowledgeCommands(ctx, repo);
  ctx.events.on(KNOWLEDGE_CHANGED, () => useKnowledgeUi.getState().bump());
  ctx.log.debug(`Knowledge tab and ${manifest.contributes.commands!.length} knowledge commands registered (the record store opens on first use)`);
};

export { manifest };
