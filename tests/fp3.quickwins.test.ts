/**
 * FP3-0 — the quick wins: a poster is proven before it is stored, Ctrl+Space
 * (view.focusWorkflow) closes every panel, inspector.toggle is a command, the
 * canvas tab strip lost its action icons (the right-click menu has them), and
 * cards share one radius token.
 */
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { useApp } from "../src/state/appStore";
import { posterDecodes, proveVideoPoster } from "../src/media/ensurePoster";
import { KEY_ACTIONS } from "../src/shortcuts/keymap";
import { DEFAULT_TOKENS } from "../src/theme/themes";
import { readFileSync } from "node:fs";

const SOURCES = import.meta.glob("/src/{canvas/TabsBar.tsx,canvas/nodes/GenVideoNode.tsx,canvas/nodes/GenImageNode.tsx,canvas/ToolsRail.tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function bus() {
  const b = createCommandBus();
  registerCoreCommands(b);
  b.setHooks({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
  return b;
}

describe("proven posters (generated videos)", () => {
  it("an empty blob never counts as a poster; non-empty bytes do (headless trusts them)", async () => {
    expect(await posterDecodes(new Blob([], { type: "image/jpeg" }))).toBe(false);
    expect(await posterDecodes(null)).toBe(false);
    expect(await posterDecodes(new Blob(["jpeg-bytes"], { type: "image/jpeg" }))).toBe(true);
  });
  it("proveVideoPoster keeps a good provider poster, and reports 'empty' headless when there is none (the browser decodes the first frame instead)", async () => {
    const good = new Blob(["jpeg-bytes"], { type: "image/jpeg" });
    expect(await proveVideoPoster(good, "blob:x")).toMatchObject({ poster: good, source: "provider" });
    const none = await proveVideoPoster(null, "blob:x");
    expect(none.source).toBe("empty");
    expect(none.poster.size).toBe(0);
  });
  it("every card picture goes through PosterImg (an onError fallback to the average colour — never the broken-image glyph)", () => {
    // F2a: the media card shows its picture through CardMedia's CardPicture (the colour on error, a repair for a video) — tests/cardMedia.characterization.test.ts
    for (const f of ["/src/canvas/nodes/GenVideoNode.tsx", "/src/canvas/nodes/GenImageNode.tsx"]) {
      expect(SOURCES[f], f).toContain("<PosterImg");
      expect(SOURCES[f].match(/<img className="poster" src=\{(graded|posterUrl|url)/g) ?? [], f).toEqual([]);
    }
  });
});

describe("view.focusWorkflow + inspector.toggle", () => {
  it("focusWorkflow closes the dock, the Inspector, fullscreen, the palette and the cheat sheet", async () => {
    const b = bus();
    const app = useApp.getState();
    app.setSidebarPanel("navigator");
    app.setInspectorOpen(true);
    app.setFullscreen({ nodeId: "n1" });
    app.togglePalette(true);
    app.toggleCheatsheet(true);
    const r = await b.dispatch("view.focusWorkflow", {});
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const s = useApp.getState();
    expect(s.sidebarPanel).toBeNull();
    expect(s.inspectorOpen).toBe(false);
    expect(s.fullscreen).toBeNull();
    expect(s.paletteOpen).toBe(false);
    expect(s.cheatsheetOpen).toBe(false);
    expect(b.getSpec("view.focusWorkflow")).toMatchObject({ agentVisible: true, undo: "none", availableWhen: "canvasOpen" });
  });
  it("inspector.toggle flips, forces, and is the rail's door (no direct store write there)", async () => {
    const b = bus();
    useApp.getState().setInspectorOpen(false);
    await b.dispatch("inspector.toggle", {});
    expect(useApp.getState().inspectorOpen).toBe(true);
    await b.dispatch("inspector.toggle", { open: true });
    expect(useApp.getState().inspectorOpen).toBe(true);
    await b.dispatch("inspector.toggle", { open: false });
    expect(useApp.getState().inspectorOpen).toBe(false);
    expect(SOURCES["/src/canvas/ToolsRail.tsx"]).not.toContain("setInspectorOpen(");
  });
  it("Ctrl+Space is the rebindable default of view.focusWorkflow", () => {
    expect(KEY_ACTIONS.find((a) => a.id === "view.focusWorkflow")?.def).toBe("Ctrl+Space");
  });
});

describe("the canvas tab strip and the card radius", () => {
  it("the strip has no delete / duplicate icons — the right-click menu carries Rename / Duplicate / Delete…", () => {
    const src = SOURCES["/src/canvas/TabsBar.tsx"];
    expect(src).not.toContain("TrashSimple");
    expect(src).not.toContain("CopyIcon");
    expect(src).toContain("onContextMenu");
    for (const label of ['"Rename"', '"Duplicate"', '"Delete…"', '"Open"']) expect(src).toContain(label);
  });
  it("cards share --radius-card (token in both the stylesheet and DEFAULT_TOKENS), and every card surface uses it", () => {
    expect(DEFAULT_TOKENS["--radius-card"]).toBe("3px"); // 2026-09-13: even squarer (the user)
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"); // vite empties a CSS ?raw import under vitest — read the file
    expect(css).toContain("--radius-card: 3px;");
    expect(css).toMatch(/\.asset-card \{[^}]*border-radius: var\(--radius-card\)/);
    expect(css).toMatch(/\.asset-lod \{[^}]*border-radius: var\(--radius-card\)/);
    expect(css).toMatch(/\.react-flow__node \{ border-radius: var\(--radius-card\); \}/);
  });
});
