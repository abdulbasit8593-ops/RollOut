/**
 * FP3-3 — the Library dock panel: its own head (title + search + the videos /
 * images toggles), no inner directory panel in the canvas embed, no collapse
 * icon in any dock head, hairline resize handles.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { useLibrary } from "../src/plugins/library/libraryStore";

const SOURCES = import.meta.glob("/src/{sidebar/LeftDock.tsx,plugins/library/LibraryView.tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const css = () => readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("the Library dock panel (FP3-3)", () => {
  it("the canvas embed renders EmbedHead (title, search, videos / images) and never the inner directory Sidebar or its toggle", () => {
    const view = SOURCES["/src/plugins/library/LibraryView.tsx"];
    expect(view).toContain("function EmbedHead()");
    expect(view).toContain("{canvasEmbed && <EmbedHead />}");
    expect(view).toContain("{sideOpen && !canvasEmbed && <Sidebar />}");
    expect(view).toContain("<Toolbar search={!canvasEmbed} />");
    // the head has exactly the two kind toggles (no "all" button — a pressed toggle clicked again means everything)
    const head = view.slice(view.indexOf("function EmbedHead()"), view.indexOf("function Toolbar("));
    expect(head.match(/lib-kind-btn/g)).toHaveLength(3); // videos / images / audio (2026-09-17)
    expect(head).toContain("<FilmStrip");
    expect(head).toContain("<ImageSquare");
    expect(head).not.toContain("SquaresFour");
    expect(head).toContain('mediaKind: filters.mediaKind === k ? "all" : k');
  });

  it("no dock head carries a collapse icon (the strip icon and Ctrl+B collapse); the Library's generic head is hidden by CSS", () => {
    const dock = SOURCES["/src/sidebar/LeftDock.tsx"];
    expect(dock).not.toContain("SidebarSimpleIcon");
    expect(dock).not.toContain('title="Collapse the sidebar');
    expect(dock).toContain('data-panel={panel.id}');
    expect(css()).toContain('.dock-panel[data-panel="library"] .dock-panel-head { display: none; }');
  });

  it("resize handles are hairlines — no accent fill", () => {
    const s = css();
    const handle = s.slice(s.indexOf(".panel-resize {"), s.indexOf(".panel-resize {") + 400);
    expect(handle).toContain("width: 5px");
    expect(handle).not.toContain("color-mix(in srgb, var(--accent)");
    expect(handle).toContain("linear-gradient");
    const drawer = s.slice(s.indexOf(".drawer-resize:hover"), s.indexOf(".drawer-resize:hover") + 200);
    expect(drawer).not.toContain("--accent");
  });

  it("the kind toggle is a plain filter write: video / image, and the same kind again = all", () => {
    const st = useLibrary.getState();
    st.setFilters({ mediaKind: "video" });
    expect(useLibrary.getState().filters.mediaKind).toBe("video");
    const k = "video" as const;
    st.setFilters({ mediaKind: useLibrary.getState().filters.mediaKind === k ? "all" : k });
    expect(useLibrary.getState().filters.mediaKind).toBe("all");
  });
});
