/**
 * The Docs Hub tab (Phase 8, P8.3): a sidebar tree — the kernel handbook
 * first, then one group per enabled plugin with its version badge — a search
 * box over the whole index, and the rendered page. Links to other .md pages
 * open in place; #heading links scroll; external links are copied to the
 * clipboard (the shell has no browser-opener permission — by design).
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import { BookOpenIcon } from "@phosphor-icons/react/dist/csr/BookOpen";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/dist/csr/MagnifyingGlass";
import { PuzzlePieceIcon } from "@phosphor-icons/react/dist/csr/PuzzlePiece";
import { resolveDocLink, searchDocs } from "../../kernel/docs/docsIndex";
import { useApp } from "../../state/appStore";
import { MarkdownView } from "./render";
import { getDocsHub, setDocsHub, subscribeDocsHub } from "./store";

export function DocsHubView() {
  const s = useSyncExternalStore(subscribeDocsHub, getDocsHub, getDocsHub);
  const bodyRef = useRef<HTMLDivElement>(null);
  const doc = s.entries.find((e) => e.id === s.selectedId) ?? null;

  useEffect(() => {
    if (!bodyRef.current) return;
    if (s.pendingSlug) {
      bodyRef.current.querySelector(`#${CSS.escape(s.pendingSlug)}`)?.scrollIntoView({ block: "start" });
      setDocsHub({ pendingSlug: null });
    }
  }, [s.pendingSlug, s.selectedId]);

  const select = (id: string, slug?: string) => {
    setDocsHub({ selectedId: id, pendingSlug: slug ?? null });
    if (!slug && bodyRef.current) bodyRef.current.scrollTop = 0;
  };

  const onLink = (href: string) => {
    if (!doc) return;
    const target = resolveDocLink(doc, href, s.entries);
    if (target) {
      select(target.id, target.slug);
      return;
    }
    if (/^https?:/i.test(href)) {
      const copy = navigator.clipboard?.writeText(href);
      if (copy) copy.then(() => useApp.getState().toast("Link copied — paste it in a browser"), () => useApp.getState().toast(`Could not copy — the link is: ${href}`));
      else useApp.getState().toast(`Open in a browser: ${href}`);
      return;
    }
    useApp.getState().toast(`No page for "${href}" here`);
  };

  return (
    <div className="docs-hub">
      <div className="dh-side">
        <input
          className="dh-search"
          aria-label="Search the docs"
          placeholder="Search the docs…"
          value={s.query}
          onChange={(e) => {
            const query = e.target.value;
            setDocsHub({ query, hits: searchDocs(s.entries, query) });
          }}
        />
        {s.query.trim() !== "" ? (
          <>
            <div className="dh-group">
              <MagnifyingGlassIcon size={12} />
              {s.hits.length} result{s.hits.length === 1 ? "" : "s"}
            </div>
            {s.hits.map((h) => (
              <button key={h.id + (h.slug ?? "")} className={`dh-row${h.id === s.selectedId ? " on" : ""}`} onClick={() => select(h.id, h.slug)}>
                {h.title} <span className="dh-hit-snippet">{h.groupTitle}{h.snippet ? ` — ${h.snippet}` : ""}</span>
              </button>
            ))}
          </>
        ) : (
          s.groups.map((g) => (
            <div key={g.id}>
              <div className="dh-group">
                {g.version ? <PuzzlePieceIcon size={12} /> : <BookOpenIcon size={12} />}
                {g.title}
                {g.version && <span className="dh-badge">v{g.version}</span>}
              </div>
              {g.pages.map((p) => (
                <button key={p.id} className={`dh-row${p.id === s.selectedId ? " on" : ""}`} onClick={() => select(p.id)}>
                  {p.title}
                </button>
              ))}
            </div>
          ))
        )}
      </div>
      <div className="dh-body" ref={bodyRef}>
        {doc ? (
          <div className="dh-doc">
            {doc.description && <div className="dh-desc">{doc.description}</div>}
            <MarkdownView body={doc.body} onLink={onLink} />
          </div>
        ) : (
          <div className="lib-note">No documents indexed yet.</div>
        )}
      </div>
    </div>
  );
}
