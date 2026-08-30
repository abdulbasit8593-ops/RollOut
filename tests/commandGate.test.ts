/**
 * The Phase 2 gate (I12): no live UI file calls a doorway function directly —
 * every user-initiated mutation goes through dispatch(). Sources are read
 * through Vite's raw glob, like tests/kernelImports.test.ts.
 */
import { describe, expect, it } from "vitest";

const UI = import.meta.glob("/src/**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Doorway functions a .tsx file may no longer call (the command handlers in src/commands/ do). */
export const DOORWAYS = [
  "ingestFiles", "importViaPicker", "generateImages", "generateVideos", "addItemToCanvas", "sendPromptImageToCanvas", "buildDocCanvases",
  "spawnFrameGens", "spawnIngredientGens", "assignFrame", "assignFrameFromSpec", "deleteActiveCanvas", "createCanvas", "duplicateActiveCanvas",
  "renameActiveCanvas", "switchToCanvas", "sendToLibrary", "addRefUploads", "setFrameUpload", "togglePick", "toggleLike", "expandStackFor",
  "recollapseBatch", "deleteUnpicked", "expandRefs", "collapseRefs", "rearrange", "copySelection", "pasteGraph", "leaveProject", "enterProject",
  "deleteProject", "createProject", "placeScreenshotNode", "applyPromptToGenerator",
];

export function offendersIn(file: string, src: string): string[] {
  const out: string[] = [];
  for (const d of DOORWAYS) {
    // a call `name(` not preceded by an identifier char or a dot (so `x.rearrange(` in a handler object still counts, but `foo_rearrange(` does not)
    const call = new RegExp(`(?<![\\w])${d}\\(`);
    const definition = new RegExp(`function ${d}\\(`);
    if (call.test(src) && !definition.test(src)) out.push(`${file}: ${d}(`);
  }
  return out;
}

describe("Phase 2 gate — UI dispatches, never calls doorways", () => {
  it("no .tsx outside src/commands/ calls a doorway function", () => {
    const offenders: string[] = [];
    for (const [file, src] of Object.entries(UI)) {
      if (file.startsWith("/src/commands/")) continue;
      offenders.push(...offendersIn(file, src));
    }
    expect(offenders).toEqual([]);
  });

  it("Phase 8: no .tsx imports the installed-plugins wiring — install/uninstall/consent go through plugins.* commands (UI-only, K17)", () => {
    // the ONE exemption: the boot shell wires the discover step — it manages plugins through commands like everyone else
    const offenders = Object.entries(UI)
      .filter(([file, src]) => !file.startsWith("/src/commands/") && file !== "/src/BrollCanvasApp.tsx" && src.includes("plugins/installedWiring"))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });

  it("the checker sees a call and ignores the definition", () => {
    expect(offendersIn("/src/x.tsx", "void rearrange(ids);")).toEqual(["/src/x.tsx: rearrange("]);
    expect(offendersIn("/src/x.tsx", "export async function takeScreenshot() {}")).toEqual([]);
    expect(offendersIn("/src/x.tsx", 'dispatch("gen.rearrange", { nodeIds })')).toEqual([]);
  });
});
