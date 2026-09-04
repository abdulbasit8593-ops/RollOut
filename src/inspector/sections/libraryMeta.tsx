/**
 * Details / Library (media nodes, order 20 — TEMPORARY): the ref-02 form
 * moved here as-is for library-backed nodes — description, categories, tags,
 * stars, colour label, and the facts (id, size, locations). A media node that
 * is not in the Library yet gets one button: Send to Library (the
 * `library.sendNodeToLibrary` bridge; images go through the same identity
 * rule as videos). FP1-6 replaces this section with the Library plugin's own.
 * Metadata writes go straight to the library store, as the old editor's did —
 * the Library keeps no undo history (documented in inspector.md).
 */
import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { run } from "../../commands/ui";
import { useCanvas } from "../../state/canvasStore";
import { useFacets, useLibrary } from "../../library/libraryStore";
import { ChipEditor } from "../../library/LibraryView";
import { StarRow } from "../../library/StarRow";
import { AutoInput } from "../../library/AutoInput";
import { LIBRARY_COLORS, type LibraryItem } from "../../library/types";
import { absolutePath } from "../../library/libraryCore";
import { isTauri } from "../../platform/platform";
import { formatDuration } from "../../utils/format";
import { isDisplayable } from "../../preview/displayable";
import { formatBytes } from "./nameInfo";

function Form({ item }: { item: LibraryItem }) {
  const roots = useLibrary((s) => s.roots);
  const { tags, categories } = useFacets();
  const update = (patch: Partial<LibraryItem>) => useLibrary.getState().updateItem(item.id, patch);
  // the description is typed locally and written on commit (blur / Enter), as the old editor did — never a store write per keystroke
  const [description, setDescription] = useState(item.description);
  useEffect(() => setDescription(item.description), [item.id, item.description]);
  return (
    <div className="library-meta">
      <label className="meta-label">Description</label>
      <AutoInput
        multiline
        className="lib-desc"
        value={description}
        onChange={setDescription}
        onCommit={() => description !== item.description && update({ description })}
        suggestions={[]}
        placeholder="What's in this clip, how it's shot, where it works…"
      />
      <ChipEditor label="Categories" placeholder="e.g. product, lifestyle…" values={item.categories} pool={categories} onChange={(next) => update({ categories: next })} />
      <ChipEditor label="Tags" placeholder="Add a tag, press Enter" values={item.tags} pool={tags} onChange={(next) => update({ tags: next })} />
      <label className="meta-label">Stars</label>
      <StarRow value={item.stars} size={16} onChange={(stars) => update({ stars })} />
      <label className="meta-label">Color label</label>
      <div className="lib-colors">
        {LIBRARY_COLORS.map((c) => (
          <button key={c} className={`color-dot ${c} ${item.color === c ? "on" : ""}`} title={c} onClick={() => update({ color: item.color === c ? null : c })} />
        ))}
      </div>
      <div className="meta-facts">
        <div>
          <em>ID</em>
          <span className="mono">{item.id}</span>
          <button className="icon-btn inline" title="Copy id" onClick={() => void navigator.clipboard.writeText(item.id)}>
            <Copy size={11} />
          </button>
        </div>
        <div>
          <em>Size</em>
          {formatBytes(item.size)}
        </div>
        <div>
          <em>Media</em>
          {item.width ? `${item.width}×${item.height}` : "—"}
          {item.durationSec != null ? ` · ${formatDuration(item.durationSec)}` : ""}
        </div>
        <details className="fact-prompt loc-details">
          <summary>
            <em>Locations</em>
            <span className="loc-count">{item.locations.length === 0 ? "offline" : item.locations.length}</span>
          </summary>
          <span>
            {item.locations.length === 0 && "none (file offline — metadata kept)"}
            {item.locations.map((loc) => {
              const root = roots.find((r) => r.id === loc.rootId);
              const label = root ? `${root.name}/${loc.relPath}` : loc.relPath;
              const abs = root && isTauri ? absolutePath(root, loc.relPath) : null;
              return (
                <span key={`${loc.rootId}-${loc.relPath}`} className="loc-line" title={abs ?? label}>
                  {label}
                  {abs && (
                    <button className="icon-btn inline" title="Copy full path" onClick={() => void navigator.clipboard.writeText(abs)}>
                      <Copy size={11} />
                    </button>
                  )}
                </span>
              );
            })}
          </span>
        </details>
      </div>
    </div>
  );
}

export function LibraryMetaSection({ nodeId }: { nodeId: string }) {
  const node = useCanvas((s) => s.nodes.find((n) => n.id === nodeId));
  const libId = (node?.data as { libraryItemId?: string } | undefined)?.libraryItemId;
  const item = useLibrary((s) => (libId ? s.items[libId] : undefined));
  if (!node) return null;
  if (item) return <Form item={item} />;
  if (!isDisplayable(node)) return <div className="lib-note">The Library takes finished media — this one is not ready yet.</div>;
  return (
    <div className="library-meta">
      <div className="lib-note">Not in the Library yet.</div>
      <div className="meta-actions">
        <button className="panel-btn" title="File it under Canvas · <this canvas> in the Library (same bytes, one identity)" onClick={() => void run("library.sendNodeToLibrary", { nodeId })}>
          Send to Library
        </button>
      </div>
    </div>
  );
}
