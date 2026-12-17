/**
 * The ref-02 metadata form of ONE library item (FP1-6): description,
 * categories, tags, stars, colour label, then the facts (id, size, media,
 * locations). Shared by the Library tab's preview pane and the Inspector's
 * Details / Library section. Writes go straight to the library store, as the
 * old editor's did — through `library.setItemMeta` (I18); the Library keeps no undo history; the description is
 * typed locally and written on commit, never per keystroke.
 */
import { useEffect, useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { useFacets, useLibrary } from "./libraryStore";
import { ChipEditor } from "./LibraryView";
import { StarRow } from "./StarRow";
import { ClipDescriptionView } from "./ClipDescriptionView";
import { AutoInput } from "./AutoInput";
import type { LibraryItem } from "./types";
import { LIBRARY_COLORS } from "./types";
import { run } from "../../commands/ui";
import { absolutePath } from "./libraryCore";
import { isTauri } from "../../platform/platform";
import { formatDuration } from "../../utils/format";
import { formatBytes } from "../../inspector/format";

export function ItemMetaForm({ item, withName = false }: { item: LibraryItem; withName?: boolean }) {
  const roots = useLibrary((s) => s.roots);
  const allItems = useLibrary((s) => s.items);
  const { tags, categories } = useFacets();
  // every write is a command (I18): the Library keeps no history, so the command is undo:"none"
  const update = (patch: Partial<Pick<LibraryItem, "name" | "description" | "categories" | "tags" | "stars" | "color">>) => void run("library.setItemMeta", { itemId: item.id, patch });
  const pools = useMemo(() => {
    const list = Object.values(allItems);
    return { names: [...new Set(list.map((i) => i.name))].sort(), descs: [...new Set(list.map((i) => i.description).filter(Boolean))].sort() };
  }, [allItems]);
  const [name, setName] = useState(item.name);
  const [description, setDescription] = useState(item.description);
  useEffect(() => setName(item.name), [item.id, item.name]);
  useEffect(() => setDescription(item.description), [item.id, item.description]);
  return (
    <div className="library-meta">
      {withName && (
        <>
          <label className="meta-label">Name</label>
          <AutoInput className="edit-name" value={name} onChange={setName} onCommit={() => name.trim() && name !== item.name && update({ name: name.trim() })} suggestions={pools.names} placeholder="Clip name" />
        </>
      )}
      <label className="meta-label">Description</label>
      <AutoInput
        multiline
        className="lib-desc"
        value={description}
        onChange={setDescription}
        onCommit={() => description !== item.description && update({ description })}
        suggestions={pools.descs}
        placeholder="What's in this clip, how it's shot, where it works…"
      />
      <ChipEditor label="Categories" placeholder="" values={item.categories} pool={categories} onChange={(next) => update({ categories: next })} />
      <ChipEditor label="Tags" placeholder="" values={item.tags} pool={tags} onChange={(next) => update({ tags: next })} />
      <label className="meta-label">Stars</label>
      <StarRow value={item.stars} size={16} onChange={(stars) => update({ stars })} />
      <label className="meta-label">Color label</label>
      <div className="lib-colors">
        {LIBRARY_COLORS.map((c) => (
          <button key={c} className={`color-dot ${c} ${item.color === c ? "on" : ""}`} title={c} onClick={() => update({ color: item.color === c ? null : c })} />
        ))}
      </div>
      {item.desc && <ClipDescriptionView desc={item.desc} />}
      {item.origin && (item.origin.prompt || item.origin.projectName || item.origin.model) && (
        <div className="meta-facts">
          {item.origin.prompt && (
            <div className="fact-prompt">
              <em>Prompt</em>
              <span>{item.origin.prompt}</span>
            </div>
          )}
          {item.origin.projectName && (
            <div>
              <em>Project</em>
              {item.origin.projectName}
            </div>
          )}
          {item.origin.model && (
            <div>
              <em>Model</em>
              {item.origin.model}
            </div>
          )}
          {item.origin.createdAt && (
            <div>
              <em>Created</em>
              {new Date(item.origin.createdAt).toLocaleString()}
            </div>
          )}
        </div>
      )}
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
