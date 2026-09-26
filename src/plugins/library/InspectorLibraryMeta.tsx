/**
 * The Inspector's "Library" section (FP1-6; whole since 2026-09-17): the
 * full metadata form for every media card — description, categories, tags,
 * stars, colour label, then the facts. A card already in the Library edits
 * its item straight away (`library.setItemMeta`). A card NOT in the Library
 * yet shows the SAME form: its first commit files the card into the Library
 * (`library.sendNodeToLibrary`) and then writes the metadata — so the user
 * never meets a "Send to Library" hurdle before describing a clip.
 */
import { useState } from "react";
import { run } from "../../commands/ui";
import { canvasIndex } from "../../state/canvasIndex";
import { useNodeContent } from "../../state/useCanvasIndex";
import { useFacets, useLibrary } from "./libraryStore";
import { isDisplayable } from "../../preview/displayable";
import { ItemMetaForm } from "./ItemMetaForm";
import { ChipEditor } from "./LibraryView";
import { StarRow } from "./StarRow";
import { AutoInput } from "./AutoInput";
import { LIBRARY_COLORS, type LibraryColor, type LibraryItem, type Stars } from "./types";

type Draft = Pick<LibraryItem, "description" | "categories" | "tags" | "stars" | "color">;
const EMPTY: Draft = { description: "", categories: [], tags: [], stars: 0, color: null };

/** the form for a card that is not in the Library yet: the first commit files it, then the metadata lands on the new item */
function DraftMetaForm({ nodeId }: { nodeId: string }) {
  const { tags, categories } = useFacets();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [busy, setBusy] = useState(false);
  const commit = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (busy) return;
    setBusy(true);
    void (async () => {
      const sent = await run("library.sendNodeToLibrary", { nodeId });
      if (!sent.ok) return;
      const itemId = (canvasIndex.current().nodeById.get(nodeId)?.data as { libraryItemId?: string } | undefined)?.libraryItemId;
      if (itemId) await run("library.setItemMeta", { itemId, patch: next });
    })().finally(() => setBusy(false));
  };
  return (
    <div className="library-meta">
      <label className="meta-label">Description</label>
      <AutoInput multiline className="lib-desc" value={draft.description} onChange={(description) => setDraft((d) => ({ ...d, description }))} onCommit={() => draft.description.trim() && commit({})} suggestions={[]} placeholder="" />
      <ChipEditor label="Categories" placeholder="" values={draft.categories} pool={categories} onChange={(categories) => commit({ categories })} />
      <ChipEditor label="Tags" placeholder="" values={draft.tags} pool={tags} onChange={(tagsNext) => commit({ tags: tagsNext })} />
      <label className="meta-label">Stars</label>
      <StarRow value={draft.stars} size={16} onChange={(stars: Stars) => commit({ stars })} />
      <label className="meta-label">Color label</label>
      <div className="lib-colors">
        {LIBRARY_COLORS.map((c: LibraryColor) => (
          <button key={c} className={`color-dot ${c} ${draft.color === c ? "on" : ""}`} title={c} onClick={() => commit({ color: draft.color === c ? null : c })} />
        ))}
      </div>
      <div className="meta-facts">
        <div>
          <em>Library</em>
          <span className="lib-note">{busy ? "Filing it into the Library…" : "Not filed yet — the first thing you write files it under this canvas."}</span>
        </div>
      </div>
    </div>
  );
}

export function LibraryMetaSection({ nodeId }: { nodeId: string }) {
  const node = useNodeContent(nodeId); // type + data only: a drag frame never re-renders the form
  const libId = (node?.data as { libraryItemId?: string } | undefined)?.libraryItemId;
  const item = useLibrary((s) => (libId ? s.items[libId] : undefined));
  if (!node) return null;
  if (item) return <ItemMetaForm item={item} />;
  if (!isDisplayable(node)) return <div className="lib-note">The Library takes finished media — this one is not ready yet.</div>;
  return <DraftMetaForm nodeId={nodeId} />;
}
