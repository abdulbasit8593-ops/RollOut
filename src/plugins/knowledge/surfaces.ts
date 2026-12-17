/**
 * The Knowledge tab's key surface, `knowledge.view` (the tab's default
 * surface; the key router, src/shortcuts/router.ts, owns every key):
 *   /  focus the search field
 *   A  accept the ticked proposals (else the one in the detail pane)
 *   D  drop them the same way
 * Every row answers null when there is nothing to act on, so the key walks on
 * (and a key typed into a text field never reaches here — the router's rule).
 */
import type { Binding } from "../../kernel/registry/surfaces";
import type { PluginContext } from "../../kernel/plugins/context";
import { focusKnowledgeSearch, hasKnowledgeSearch } from "./ui/searchHandle";
import { useKnowledgeUi } from "./ui/store";

export const KNOWLEDGE_SURFACE = "knowledge.view";

export function knowledgeBindings(): Binding[] {
  const act = (command: "knowledge.accept" | "knowledge.drop") => () => {
    const ids = useKnowledgeUi.getState().keyTargets;
    return ids.length > 0 ? { command, params: { ids } } : null;
  };
  return [
    { id: "knowledge.key.search", label: "Knowledge · focus the search", match: { combo: "/" }, repeat: "ignore", run: () => (hasKnowledgeSearch() ? { local: "focus the search", run: () => void focusKnowledgeSearch() } : null) },
    { id: "knowledge.key.accept", label: "Knowledge · accept the selected proposals", match: { combo: "A" }, repeat: "ignore", run: act("knowledge.accept") },
    { id: "knowledge.key.drop", label: "Knowledge · drop the selected proposals", match: { combo: "D" }, repeat: "ignore", run: act("knowledge.drop") },
  ];
}

export function armKnowledgeSurface(surfaces: PluginContext["surfaces"], tabId: string): () => void {
  return surfaces.register({ id: KNOWLEDGE_SURFACE, label: "Knowledge tab", defaultFor: [tabId], bindings: knowledgeBindings() });
}
