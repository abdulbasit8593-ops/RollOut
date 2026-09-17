/**
 * Details / Tags & categories (media nodes, order 5 — 2026-09-16): ONE search
 * box. Type `#word` for a tag, `@word` for a category (a bare word is a tag),
 * pick from the suggestions (every tag / category already used on this
 * canvas or in the Library) or press Enter; the chips below remove with ✕.
 * Each change is one `node.setTags` (I18; one undo step) — the Library twin
 * of a filed card follows through the seam.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { XIcon } from "@phosphor-icons/react/dist/csr/X";
import { run } from "../../commands/ui";
import { canvasStore, useCanvas } from "../../state/canvasStore";
import { libraryAccess } from "../../state/libraryAccess";

type Facet = "tag" | "category";
interface Suggestion {
  facet: Facet;
  value: string;
}

/** `@x` → category, `#x` or `x` → tag; empty → null */
export function parseFacetToken(raw: string): Suggestion | null {
  const t = raw.trim();
  if (!t) return null;
  if (t.startsWith("@")) return t.length > 1 ? { facet: "category", value: t.slice(1).trim() } : null;
  if (t.startsWith("#")) return t.length > 1 ? { facet: "tag", value: t.slice(1).trim() } : null;
  return { facet: "tag", value: t };
}

/** the pool of every tag and category in use — the open canvas's nodes plus the Library's items */
function useFacetPool(): { tags: string[]; categories: string[] } {
  // perf (2026-09-17): a drag replaces the nodes array every frame — subscribe to the tags THEMSELVES (a string), not the array
  const tagKey = useCanvas((s) => {
    let k = "";
    for (const n of s.nodes) {
      const d = n.data as { tags?: unknown; categories?: unknown };
      if (Array.isArray(d.tags) && d.tags.length) k += `#${d.tags.join("#")}`;
      if (Array.isArray(d.categories) && d.categories.length) k += `@${d.categories.join("@")}`;
    }
    return k;
  });
  const items = libraryAccess().store((s) => s.items);
  return useMemo(() => {
    const tags = new Set<string>();
    const cats = new Set<string>();
    for (const n of canvasStore.getState().nodes) {
      const d = n.data as { tags?: unknown; categories?: unknown };
      if (Array.isArray(d.tags)) d.tags.forEach((t) => typeof t === "string" && tags.add(t));
      if (Array.isArray(d.categories)) d.categories.forEach((c) => typeof c === "string" && cats.add(c));
    }
    for (const it of Object.values(items)) {
      it.tags?.forEach((t) => tags.add(t));
      it.categories?.forEach((c) => cats.add(c));
    }
    return { tags: [...tags].sort(), categories: [...cats].sort() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tagKey, items]);
}

export function TagsSection({ nodeId }: { nodeId: string }) {
  const data = useCanvas((s) => s.nodes.find((n) => n.id === nodeId)?.data as { tags?: string[]; categories?: string[] } | undefined);
  const pool = useFacetPool();
  const [draft, setDraft] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => setDraft(""), [nodeId]);
  if (!data) return null;
  const tags = data.tags ?? [];
  const categories = data.categories ?? [];
  const token = parseFacetToken(draft);
  const needle = token?.value.toLowerCase() ?? "";
  const explicit = draft.trim().startsWith("@") || draft.trim().startsWith("#");
  const suggestions: Suggestion[] = [];
  if (!token || token.facet === "tag" || !explicit) for (const t of pool.tags) if (!tags.includes(t) && (!needle || t.toLowerCase().includes(needle))) suggestions.push({ facet: "tag", value: t });
  if (!token || token.facet === "category" || !explicit) for (const c of pool.categories) if (!categories.includes(c) && (!needle || c.toLowerCase().includes(needle))) suggestions.push({ facet: "category", value: c });
  const shown = suggestions.slice(0, 8);
  const commit = (patch: { tags?: string[]; categories?: string[] }) => void run("node.setTags", { nodeId, ...patch });
  const add = (s: Suggestion | null) => {
    if (!s || !s.value) return;
    if (s.facet === "tag" && !tags.includes(s.value)) commit({ tags: [...tags, s.value] });
    if (s.facet === "category" && !categories.includes(s.value)) commit({ categories: [...categories, s.value] });
    setDraft("");
    setCursor(0);
  };
  return (
    <div className="tags-section">
      <div className="tags-search">
        <input
          ref={inputRef}
          className="meta-input"
          value={draft}
          placeholder="#tag or @category — type and press Enter"
          title="# adds a tag, @ adds a category; a bare word is a tag"
          onChange={(e) => {
            setDraft(e.target.value);
            setOpen(true);
            setCursor(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "ArrowDown") {
              setCursor((c) => Math.min(shown.length - 1, c + 1));
              e.preventDefault();
            } else if (e.key === "ArrowUp") {
              setCursor((c) => Math.max(0, c - 1));
              e.preventDefault();
            } else if (e.key === "Enter") {
              e.preventDefault();
              add(open && shown[cursor] && (!token || shown[cursor].value.toLowerCase() === needle || !explicit) && needle && shown[cursor].value.toLowerCase().startsWith(needle) ? shown[cursor] : token);
            } else if (e.key === "Escape") {
              setDraft("");
              setOpen(false);
            } else if (e.key === "Backspace" && !draft) {
              if (tags.length) commit({ tags: tags.slice(0, -1) });
              else if (categories.length) commit({ categories: categories.slice(0, -1) });
            }
          }}
        />
        {open && (draft.trim() || shown.length > 0) && (
          <div className="tags-menu" role="listbox">
            {token && !shown.some((s) => s.facet === token.facet && s.value.toLowerCase() === token.value.toLowerCase()) && (
              <button className="tags-option new" onMouseDown={(e) => e.preventDefault()} onClick={() => add(token)}>
                <span className={`tags-kind ${token.facet}`}>{token.facet === "category" ? "@" : "#"}</span>
                {token.value} <em>new {token.facet}</em>
              </button>
            )}
            {shown.map((s, i) => (
              <button key={`${s.facet}:${s.value}`} className={`tags-option${i === cursor ? " on" : ""}`} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setCursor(i)} onClick={() => add(s)}>
                <span className={`tags-kind ${s.facet}`}>{s.facet === "category" ? "@" : "#"}</span>
                {s.value}
              </button>
            ))}
            {shown.length === 0 && !token && <div className="tags-empty">No tags yet — type one.</div>}
          </div>
        )}
      </div>
      {(tags.length > 0 || categories.length > 0) && (
        <div className="tag-chips">
          {categories.map((c) => (
            <span key={`c:${c}`} className="tag-chip category" title="Category">
              <b>@</b>
              {c}
              <button title="Remove" onClick={() => commit({ categories: categories.filter((x) => x !== c) })}>
                <XIcon size={10} />
              </button>
            </span>
          ))}
          {tags.map((t) => (
            <span key={`t:${t}`} className="tag-chip tag" title="Tag">
              <b>#</b>
              {t}
              <button title="Remove" onClick={() => commit({ tags: tags.filter((x) => x !== t) })}>
                <XIcon size={10} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** the pool's canvas half, for callers outside React (tests) */
export function canvasFacets(): { tags: string[]; categories: string[] } {
  const tags = new Set<string>();
  const cats = new Set<string>();
  for (const n of canvasStore.getState().nodes) {
    const d = n.data as { tags?: unknown; categories?: unknown };
    if (Array.isArray(d.tags)) d.tags.forEach((t) => typeof t === "string" && tags.add(t));
    if (Array.isArray(d.categories)) d.categories.forEach((c) => typeof c === "string" && cats.add(c));
  }
  return { tags: [...tags].sort(), categories: [...cats].sort() };
}
