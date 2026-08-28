# Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the repository a clean, version-controlled, type-checking baseline (green `npm run check` + `npm run build`), with every dead file and every ClipPilot reference gone, and the self-management scaffolding (CLAUDE.md, four project skills, pre-commit gate, chapter 17 logs) in place — so Phases 1–12 can start from a trustworthy tree.

**Architecture:** Pure subtraction plus scaffolding. No behavior of any live feature changes. Deletions are ordered so the type-checker is green after every task (move live helpers *before* deleting their old home; update test importers *before* deleting modules). The only "new code" is one moved module (`src/canvas/frameAssign.ts`), scripts, and docs.

**Tech Stack:** TypeScript 5.9, Vite 7, vitest 4, React 19, zustand 5, Tauri 2; git 2.53 (Windows), Node 24.14, npm 11. New devDependency allowed by the spec: `husky` (named in P0.4.3).

**Spec:** [docs/BCV_PLATFORM_PROMPT.md](../../BCV_PLATFORM_PROMPT.md) — Phase 0 (§ "Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management"), §0 standing instructions, §1 invariants, corner-case ledger. Pre-flight corrections to the spec that this plan applies are listed in [docs/BCV_PREFLIGHT.md](../../BCV_PREFLIGHT.md).

## Global Constraints

- **Never delete user data**; nothing in Phase 0 touches persisted shapes, IndexedDB, or `SCHEMA_VERSION` (stays `2`, `src/types.ts:8`).
- **Money paths untouched:** `src/gen/flow/flowConfig.ts` (`testMode: true`), `src/gen/flow/flowClient.ts` (`WIRE_MODEL` at :185) are not edited in this phase.
- **Invariants that must hold after every task:** I1 browser mode works; I2 `npm run tauri dev` works; I4 vitest green (assertions may move, never weaken — the only allowed count change is 107 → 102 when the duplicated `imageGenFeature` test file is deleted); I5/I6 undo + autosave untouched; I9 perf rules untouched.
- **Commit format:** `phase-0: <what> (<why>)`; one task = one commit (Task 0 makes two).
- **Gate command from Task 0 onward:** `npm run check` (= `tsc --noEmit && vitest run`). Until Task 0 lands use `npx tsc --noEmit && npx vitest run`.
- **Do not fix pre-existing inconsistencies** listed in ledger C5/C6 (rename not undoable, selectAll no rev bump, ref-upload snapshot order). Phase 0 subtracts; it does not tune.
- **Case-insensitive ClipPilot gate**, scoped: `grep -riE "clippilot|merge[ _-]?(contract|surface)" src README.md docs/architecture` must print nothing. `docs/BCV_PLATFORM_PROMPT.md` and `docs/BCV_PREFLIGHT.md` are exempt (they must mention ClipPilot).
- Decision-log entries (chapter 17) are written in the task that makes the decision, not at the end.

## File map (what this phase creates / deletes / modifies)

| Action | Path | Responsibility |
| --- | --- | --- |
| create | `.git/` (via `git init`) | version control — precondition for every commit rule |
| modify | `package.json` | add `check` script; add `husky` devDependency + `prepare` script |
| delete | `src/canvas/NodeEditor.tsx`, `src/docs/SourceEditor.tsx`, `src/preview/PlayerModal.tsx` | the 3 files that break `tsc` (7 errors) |
| create | `src/canvas/frameAssign.ts` | `assignFrame`, `assignFrameFromSpec`, `FrameSpec` (moved verbatim from `LeftPanel.tsx`) |
| modify | `src/canvas/FlowCanvas.tsx`, `src/canvas/ToolsRail.tsx`, `src/canvas/spawnGens.ts`, `tests/batchOps.test.ts` | re-point imports to `frameAssign` |
| delete | `src/panels/LeftPanel.tsx`, `src/panels/RightPanel.tsx`, `src/preview/HoverPreview.tsx`, `src/canvas/GalleryDock.tsx`, `src/gallery/GalleryView.tsx`, `src/gallery/galleryMedia.ts`, `src/terminal/TerminalDrawer.tsx`, `src/canvas/nodes/GenNode.tsx`, `src/canvas/nodes/PlusButton.tsx`, `src/docs/FrameGallery.tsx`, `src/docs/MediaPreview.tsx` | unmounted components (13 total with the 3 above) |
| delete | `src/gen/imageGenFeature.ts`, `tests/imageGenFeature.test.ts` | dead-in-prod duplicate of `genFeature.ts`; test cases are verbatim duplicates of `tests/genFeature.test.ts:41-173` |
| modify | `src/preview/displayable.ts` | keep only `isDisplayable` |
| modify | `src/state/appStore.ts`, `src/canvas/FlowCanvas.tsx`, `src/shortcuts/keymap.ts`, `src/styles.css` | remove vestigial inspector/dock state and its last live touches |
| modify | `src/gallery/galleryStore.ts`, `src/canvas/FlowCanvas.tsx` | mark `publish` deprecated; remove the dead-end "Make available globally" menu item |
| modify | `src/main.tsx`, `src/BrollCanvasApp.tsx`, `src/storage/storage.ts`, `src/storage/migrations.ts`, `src/types.ts`, `README.md` | ClipPilot/merge wording removed; dangling doc links removed |
| modify | `docs/architecture/*.md` (00–16) | remove references to deleted files and ClipPilot; fix dangling links |
| create | `docs/architecture/17-kernel-and-plugins.md` | Migration log + Decision log |
| create | `CLAUDE.md` | working agreements (spec Appendix A, with the `§0.5` citation corrected) |
| create | `.claude/skills/bcv-kernel/SKILL.md`, `.claude/skills/bcv-plugin-author/SKILL.md`, `.claude/skills/bcv-docs/SKILL.md`, `.claude/skills/bcv-verify/SKILL.md` (+ `references/`) | project skills |
| create | `scripts/scaffold.mjs`, `scripts/verify.sh` | plugin skeleton stamper; gate runner |
| create | `.husky/pre-commit` | runs `npm run check` |
| create | `CHANGELOG.md` | one line per phase |

---

### Task 0: Version control + the `check` gate (blocker fix)

**Files:**
- Create: `.git/` (git init), `CHANGELOG.md`
- Modify: `package.json:6-12` (scripts)

**Interfaces:**
- Produces: `npm run check` — the gate every later task and every later phase runs.

- [ ] **Step 1: Confirm the current state (this is the "failing test")**

Run:
```bash
cd "c:/Users/Nimra/Desktop/B Roll Software/New folder"
git rev-parse --is-inside-work-tree
npx tsc --noEmit; echo "tsc exit $?"
npx vitest run 2>&1 | tail -3
```
Expected: `fatal: not a git repository`; tsc exit `2` with 7 errors (`NodeEditor.tsx:24,61,85`, `SourceEditor.tsx:41,60`, `PlayerModal.tsx:25,26`); vitest `15 files / 107 tests` passing.

- [ ] **Step 2: Initialize git and commit the baseline exactly as it is**

`.gitignore` already ignores `node_modules`, `dist`, `src-tauri/target` (3 GB), `*.local`. `a.json` at the root is a sample document-line export referenced by guide chapters 02, 03, 12 — it is committed as-is (decision logged in Task 8). `src-tauri/B Roll Software.code-workspace` is an editor file — ignore it. The machine's **global git identity belongs to a different account** (`abdulbasit8593-ops`); set a repo-local identity so the history is attributed to you (use your own name/email):

```bash
git init -b main
git config user.name "<your name>"
git config user.email "<your email>"
printf '*.code-workspace\n' >> .gitignore
git add -A
git status --short | wc -l        # sanity: should be ~150 files, none under node_modules/ or src-tauri/target/
git commit -m "phase-0: baseline before platform conversion (no code changes; tsc currently red)"
```
Expected: one commit on `main`; `git ls-files | grep -c "^src-tauri/target"` prints `0`.

- [ ] **Step 3: Add the `check` script**

Edit `package.json` scripts to:
```json
"scripts": {
  "dev": "vite",
  "build": "tsc --noEmit && vite build",
  "preview": "vite preview",
  "test": "vitest run",
  "check": "tsc --noEmit && vitest run",
  "tauri": "tauri"
}
```

- [ ] **Step 4: Run the gate — it must still be red at this point, for the right reason**

Run: `npm run check; echo "exit $?"`
Expected: exits non-zero after printing the same 7 tsc errors (vitest does not run because `&&` short-circuits). This proves the gate wiring works before Task 1 makes it green.

- [ ] **Step 5: Create `CHANGELOG.md` and commit**

```markdown
# Changelog

## Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management
- Repository put under git; `npm run check` gate added.
```

```bash
git add package.json CHANGELOG.md
git commit -m "phase-0: add npm run check gate + CHANGELOG (standing instruction §0.3 needs it from the first edit)"
```

---

### Task 1: Delete the three files that break the type check (P0.1)

**Files:**
- Delete: `src/canvas/NodeEditor.tsx`, `src/docs/SourceEditor.tsx`, `src/preview/PlayerModal.tsx`

**Interfaces:**
- Consumes: nothing (these files have zero importers — verified by grep in pre-flight).
- Produces: a green `tsc`, therefore a working `npm run build`.

- [ ] **Step 1: Prove they are unimported (the test)**

```bash
grep -rn "NodeEditor\|SourceEditor\|PlayerModal" src tests --include=*.ts --include=*.tsx | grep -v "^src/canvas/NodeEditor.tsx\|^src/docs/SourceEditor.tsx\|^src/preview/PlayerModal.tsx"
```
Expected: no output (the guide chapters mention them, but no source file imports them).

- [ ] **Step 2: Delete**

```bash
git rm src/canvas/NodeEditor.tsx src/docs/SourceEditor.tsx src/preview/PlayerModal.tsx
```

- [ ] **Step 3: Gate goes green + build works**

Run: `npm run check && npm run build`
Expected: tsc silent, vitest `15 files / 107 tests` pass, vite writes `dist/` ("✓ built in …").

- [ ] **Step 4: Commit**

```bash
git commit -m "phase-0: delete NodeEditor/SourceEditor/PlayerModal (unmounted; referenced removed store fields; broke tsc + build)"
```

---

### Task 2: Move the live frame helpers out of the dead `LeftPanel.tsx`, then delete it (P0.2 part 1)

**Files:**
- Create: `src/canvas/frameAssign.ts`
- Modify: `src/canvas/FlowCanvas.tsx:21`, `src/canvas/ToolsRail.tsx:18`, `src/canvas/spawnGens.ts:10`, `tests/batchOps.test.ts:88`
- Delete: `src/panels/LeftPanel.tsx`

**Interfaces:**
- Produces: `export function assignFrame(sourceId: string, slot: "first" | "last"): void`, `export function assignFrameFromSpec(spec: FrameSpec, slot: "first" | "last" | "ingredient"): void`, `export interface FrameSpec { name: string; path?: string; blobKey?: string; posterKey?: string; width?: number; height?: number }` — identical signatures to today's `LeftPanel.tsx:22`, `:166`, `:154`. Phase 2 wraps these as `gen.assignFrame` / `gen.assignFrameFromSpec`.

- [ ] **Step 1: Run the existing test that pins `assignFrame` behavior (it is the safety net)**

Run: `npx vitest run tests/batchOps.test.ts`
Expected: PASS (it dynamic-imports `../src/panels/LeftPanel` at line 88 — after this task it must import `../src/canvas/frameAssign`).

- [ ] **Step 2: Create `src/canvas/frameAssign.ts` — a verbatim move of `LeftPanel.tsx` lines 22–65 (`assignFrame`), 154–161 (`FrameSpec`), 163–220 (`assignFrameFromSpec`) with the imports they need**

```ts
/**
 * Frame assignment helpers (moved verbatim out of the retired LeftPanel.tsx
 * in Phase 0). Each selected video generator gets its own duplicate of the
 * chosen image, wired as the first/last frame slot — or as an ingredient —
 * so one popular frame never fans a dozen edges across the canvas.
 * Re-assigning a slot removes the previous dock-made duplicate and its edge.
 */
import type { Node } from "@xyflow/react";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { refEdge } from "./edgeRules";
import { slotEdgeOf } from "../gen/genFeature";
import { newId } from "../utils/ids";
import { log } from "../terminal/terminalStore";

export function assignFrame(sourceId: string, slot: "first" | "last") {
  // …paste LeftPanel.tsx lines 23–64 here, unchanged…
}

export interface FrameSpec {
  name: string;
  path?: string;
  blobKey?: string;
  posterKey?: string;
  width?: number;
  height?: number;
}

/** Assign an image that may not be on the canvas yet: each selected video
 *  generator gets its own fresh asset clone, wired as the requested slot —
 *  or as a plain ingredient reference. */
export function assignFrameFromSpec(spec: FrameSpec, slot: "first" | "last" | "ingredient") {
  // …paste LeftPanel.tsx lines 167–219 here, unchanged…
}
```
Do the paste with the editor (select the ranges in `LeftPanel.tsx` and copy); do not retype the bodies. The only import-path change is `"../canvas/edgeRules"` → `"./edgeRules"`. Drop `useMemo`, `useState`, lucide, `useCanvas`, `usePosterUrl` — those belonged to the dead panel UI.

- [ ] **Step 3: Re-point the four importers**

`src/canvas/FlowCanvas.tsx:21`
```ts
import { assignFrame } from "./frameAssign";
```
`src/canvas/ToolsRail.tsx:18`
```ts
import { assignFrameFromSpec, type FrameSpec } from "./frameAssign";
```
`src/canvas/spawnGens.ts:10`
```ts
import type { FrameSpec } from "./frameAssign";
```
`tests/batchOps.test.ts:88`
```ts
    const { assignFrame } = await import("../src/canvas/frameAssign");
```

- [ ] **Step 4: Gate (LeftPanel still exists — this proves the move alone is green)**

Run: `npm run check`
Expected: PASS, 107 tests.

- [ ] **Step 5: Delete `LeftPanel.tsx` and prove nothing else imported it**

```bash
git rm src/panels/LeftPanel.tsx
grep -rn "panels/LeftPanel" src tests
```
Expected: grep prints nothing.

- [ ] **Step 6: Gate again, then commit**

Run: `npm run check`
Expected: PASS, 107 tests.

```bash
git add src/canvas/frameAssign.ts src/canvas/FlowCanvas.tsx src/canvas/ToolsRail.tsx src/canvas/spawnGens.ts tests/batchOps.test.ts
git commit -m "phase-0: move assignFrame/assignFrameFromSpec/FrameSpec to canvas/frameAssign.ts and delete LeftPanel (live helpers lived in a dead component)"
```

---

### Task 3: Delete the remaining unmounted components and their orphans (P0.2 part 2)

**Files:**
- Delete: `src/panels/RightPanel.tsx`, `src/preview/HoverPreview.tsx`, `src/canvas/GalleryDock.tsx`, `src/gallery/GalleryView.tsx`, `src/gallery/galleryMedia.ts`, `src/terminal/TerminalDrawer.tsx`, `src/canvas/nodes/GenNode.tsx`, `src/canvas/nodes/PlusButton.tsx`, `src/docs/FrameGallery.tsx`, `src/docs/MediaPreview.tsx`
- Modify: `src/preview/displayable.ts` (keep `isDisplayable` only), `src/canvas/FlowCanvas.tsx:166-195` (remove the "Make available globally" menu item), `src/gallery/galleryStore.ts` (deprecation comment on `publish`)

**Interfaces:**
- Consumes: `isDisplayable(node)` stays exported from `displayable.ts` (used by `FlowCanvas.tsx:37,350`).
- Produces: nothing new. `newGenFromImage` / `newVideoFromMedia` in `genFeature.ts` lose their last UI caller (`PlusButton`) but STAY (a test imports `newVideoFromMedia`; Phase 2 exposes them as a command).

- [ ] **Step 1: Prove each file is unimported (the test)**

```bash
for f in panels/RightPanel preview/HoverPreview canvas/GalleryDock gallery/GalleryView gallery/galleryMedia terminal/TerminalDrawer canvas/nodes/GenNode canvas/nodes/PlusButton docs/FrameGallery docs/MediaPreview; do
  echo "== $f"; grep -rn "$f\"" src tests | grep -v "^src/$f\."; done
```
Expected: for every file, the only hits are inside the other files being deleted in this same task (e.g. `galleryMedia` is imported by `GalleryDock` and `GalleryView` only). No hit from a surviving file.

- [ ] **Step 2: Delete the ten files**

```bash
git rm src/panels/RightPanel.tsx src/preview/HoverPreview.tsx src/canvas/GalleryDock.tsx src/gallery/GalleryView.tsx src/gallery/galleryMedia.ts src/terminal/TerminalDrawer.tsx src/canvas/nodes/GenNode.tsx src/canvas/nodes/PlusButton.tsx src/docs/FrameGallery.tsx src/docs/MediaPreview.tsx
```

- [ ] **Step 3: Prune `src/preview/displayable.ts` to the one live export**

Replace the whole file with:
```ts
/**
 * "Can this node be shown as media?" — used by the canvas double-click path
 * (openMediaEditor) and context menus. The panel-facing hook that used to
 * live here (useDisplayable / spatialOrder) went with the retired right
 * panel and player modal in Phase 0.
 */
import type { Node } from "@xyflow/react";
import type { AssetNodeData, GenImageData, GenVideoData } from "../types";

/** Is this node something a viewer can show? */
export function isDisplayable(node: Node): boolean {
  if (node.type === "asset") return (node.data as AssetNodeData).status === "ready";
  if (node.type === "genImage") return (node.data as GenImageData).status === "ready";
  if (node.type === "genVideo") return (node.data as GenVideoData).status === "ready";
  return false;
}
```

- [ ] **Step 4: Remove the dead-end "Make available globally" context-menu item and deprecate `publish`**

In `src/canvas/FlowCanvas.tsx`, delete lines 166–195 (the block starting `const pubImgs = selNodes.filter(` and ending with the closing `}` of `items.push({ label: \`Make available globally …`). Reason (decision D5, logged in Task 8): it writes into `broll-gallery`, a database that `libraryStore.migrateGalleryData` deletes once per machine and that no surviving UI reads — a user-facing no-op after this phase.

In `src/gallery/galleryStore.ts`, directly above the `publish` implementation (around line 184) add:
```ts
  // DEPRECATED (Phase 0): no reader UI remains after GalleryView/GalleryDock were
  // retired and the library migration deletes broll-gallery. Removal is a
  // product decision — see docs/architecture/17-kernel-and-plugins.md.
```
Do NOT delete `galleryStore.ts` — `tests/batchOps.test.ts:127` imports `canvasImages`.

- [ ] **Step 5: Gate**

Run: `npm run check`
Expected: PASS, 107 tests. If tsc complains about an unused import in `FlowCanvas.tsx` after removing the block (`noUnusedLocals` is on), remove that import too.

- [ ] **Step 6: Commit**

```bash
git add -A src/preview/displayable.ts src/canvas/FlowCanvas.tsx src/gallery/galleryStore.ts
git commit -m "phase-0: delete 10 unmounted components + galleryMedia, prune displayable to isDisplayable, drop dead-end gallery publish menu item"
```

---

### Task 4: Delete the dead-in-prod `imageGenFeature.ts` and its duplicate test (P0.2 part 3)

**Files:**
- Delete: `src/gen/imageGenFeature.ts`, `tests/imageGenFeature.test.ts`

**Interfaces:**
- Consumes: nothing. Pre-flight confirmed the test's 5 cases are verbatim duplicates of `tests/genFeature.test.ts:41-173` (same names, same assertions, only the import path differs) — there are zero unique assertions to port.

- [ ] **Step 1: Prove no production importer and confirm the duplication yourself**

```bash
grep -rn "imageGenFeature" src tests | grep -v "^src/gen/imageGenFeature.ts\|^tests/imageGenFeature.test.ts"
grep -n "^  it(" tests/imageGenFeature.test.ts
grep -n "^  it(" tests/genFeature.test.ts | head -8
```
Expected: first grep prints nothing; the five `it(` titles in `imageGenFeature.test.ts` appear verbatim among the first titles of `genFeature.test.ts`. If any title does NOT appear, copy that `it(...)` block into `tests/genFeature.test.ts` (changing the import to `../src/gen/genFeature`) before deleting.

- [ ] **Step 2: Delete**

```bash
git rm src/gen/imageGenFeature.ts tests/imageGenFeature.test.ts
```

- [ ] **Step 3: Gate — test count drops by exactly the 5 duplicates**

Run: `npm run check`
Expected: PASS, `14 files / 102 tests`.

- [ ] **Step 4: Commit**

```bash
git commit -m "phase-0: delete gen/imageGenFeature.ts + its test (zero prod importers; 5 test cases were verbatim duplicates of genFeature.test.ts)"
```

---

### Task 4b: Characterization test for the `deleteProject` cascade (closes the I10 test gap)

**Files:**
- Modify: `tests/projects.test.ts`

**Interfaces:**
- Consumes: `useProjects.getState().createProject(name, category)`, `.deleteProject(id)` (`src/projects/projectsStore.ts:95,130`); `getStorage().saveCanvas/listCanvases/getIndex/setIndex` (`src/storage/storage.ts`).
- Produces: the test the spec's I10 check column relies on (today no test calls `deleteProject`).

- [ ] **Step 1: Write the failing-by-absence test (it passes immediately if the cascade is correct — that is the point of a characterization test; if it fails, the code, not the test, is wrong)**

Append to `tests/projects.test.ts` (the file already imports `fake-indexeddb/auto`; if it does not, add `import "fake-indexeddb/auto";` as the first line):
```ts
import { useProjects } from "../src/projects/projectsStore";
import { getStorage } from "../src/storage/storage";
import { SCHEMA_VERSION } from "../src/types";

describe("deleteProject cascade (I10)", () => {
  it("deletes only the project's canvases and index entries; the other project survives", async () => {
    const p = useProjects.getState();
    const a = (await p.createProject("A", "Ai UGC"))!;
    const b = (await p.createProject("B", "Ai UGC"))!;
    const storage = getStorage();
    const mk = (id: string, projectId: string) => ({
      schemaVersion: SCHEMA_VERSION, id, name: id, projectId,
      viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [], updatedAt: 1,
    });
    await storage.saveCanvas(mk("cA1", a));
    await storage.saveCanvas(mk("cA2", a));
    await storage.saveCanvas(mk("cB1", b));
    await storage.setIndex({ order: ["cA1", "cA2", "cB1"], activeId: "cA1" });

    await p.deleteProject(a);

    const ids = (await storage.listCanvases()).map((m) => m.id).sort();
    expect(ids).toEqual(["cB1"]);
    const ix = await storage.getIndex();
    expect(ix.order).toEqual(["cB1"]);
    expect(ix.activeId).toBeNull();
    expect(useProjects.getState().projects[a]).toBeUndefined();
    expect(useProjects.getState().projects[b]).toBeDefined();
  });
});
```

- [ ] **Step 2: Run it**

Run: `npx vitest run tests/projects.test.ts`
Expected: PASS (4 tests in the file). If `activeId` is not `null`, read `projectsStore.ts:137-141` — the code clears `activeId` only when it pointed at a deleted canvas; the test above sets it to `cA1`, which is deleted, so `null` is the specified outcome.

- [ ] **Step 3: Gate + commit**

Run: `npm run check` → PASS, 103 tests.
```bash
git add tests/projects.test.ts
git commit -m "phase-0: characterization test for deleteProject cascade (I10 had no test)"
```

---

### Task 5: Sweep the vestigial inspector/dock state out of `appStore` (P0.2 part 4)

**Files:**
- Modify: `src/state/appStore.ts`, `src/canvas/FlowCanvas.tsx:273-274,435,497-500`, `src/shortcuts/keymap.ts:148`, `src/styles.css:630-632`

**Interfaces:**
- Removes from `AppState`: fields `galleryDockOpen`, `leftOpen`, `rightOpen`, `inspectorNodeId`, `rightTab`; actions `openInspector`, `setInspectorNode`, `setRightTab`, `toggleLeft`, `toggleRight`, `setGalleryDockOpen`; the `x`/`y` members of `HoverTarget` (no reader once `HoverPreview` is gone); and the dead `"gallery"` member of the `view` union (both occurrences: the `view` field and the `setView` signature — nothing sets or compares it; the spec scheduled this for Phase 7, but it belongs with this sweep).
- Keeps (LIVE, do not touch): `hover`/`setHover` (AssetNode/GenVideoNode inline video), `interacting`, `inspectorW`/`setInspectorW` (used for panel widths by ToolsRail/LibraryView/TerminalPanel despite the name), `libOpen`, `fullscreen`.

- [ ] **Step 1: Write down the live touches the compiler will NOT catch (the checklist)**

The compiler catches every TypeScript reference. It does not catch: `src/styles.css:631-632` (`.rf-right-open` / `.rf-left-open` rules) and an `onPaneClick` prop that would be left doing nothing. Both are edited explicitly below.

- [ ] **Step 2: Edit `src/state/appStore.ts`**

Remove these lines from the `AppState` interface: `inspectorNodeId`, `rightTab`, `rightOpen`, `leftOpen`, `galleryDockOpen`, `openInspector`, `setInspectorNode`, `setRightTab`, `toggleRight`, `toggleLeft`, `setGalleryDockOpen`. Remove the matching initial values and implementations in `create<AppState>(...)` (`inspectorNodeId: null`, `rightTab: "metadata"`, `rightOpen: false`, `leftOpen: false`, `galleryDockOpen: false`, and the six action bodies at lines 163, 175–179). Change `HoverTarget` to:
```ts
export interface HoverTarget {
  nodeId: string;
}
```
Replace the header comment (lines 1–5) with:
```ts
/**
 * App-level UI state: the tab strip, the active tool, which view is showing,
 * the single hover slot (inline card video), the fullscreen slot, panel
 * widths, toasts, and the ingest counter. Everything about the canvas
 * *content* lives in canvasStore instead.
 */
```

- [ ] **Step 3: Let tsc list every reference, then fix each**

Run: `npx tsc --noEmit`
Expected errors (fix each):
- `src/canvas/FlowCanvas.tsx:273-274` → delete the two `useApp` selectors for `rightOpen`/`leftOpen`.
- `src/canvas/FlowCanvas.tsx:435` → change the className to `` className={handActive ? "tool-hand" : ""} ``.
- `src/canvas/FlowCanvas.tsx:497-500` → delete the whole `onPaneClick={…}` prop (its only job was closing the retired inspector).
- `src/shortcuts/keymap.ts:148` → delete the line `if (app.rightOpen) return app.toggleRight(false);` (Esc now: cheatsheet → clear selection).
- `src/canvas/nodes/AssetNode.tsx` / `GenVideoNode.tsx` → where `setHover({ nodeId, x, y })` is called, pass `{ nodeId }` only.
Any other error tsc reports is a reference this checklist missed — fix it the same way (delete the dead read/write).

- [ ] **Step 4: Remove the two orphan CSS rules**

Delete `src/styles.css:630-632`:
```css
/* slide React Flow's corner widgets out from under an open side panel */
.rf-right-open .react-flow__panel.right { right: 340px; }
.rf-left-open .react-flow__panel.left { left: 284px; }
```

- [ ] **Step 5: Gate + the two manual checks the compiler cannot do**

Run: `npm run check` → PASS, 102 tests.
Run: `npm run dev`, open http://localhost:5173, open a project: (a) select a node, press **Esc** → selection clears; (b) click empty canvas → nothing breaks, no console error; (c) hover a video card → inline preview still plays (proves `hover` survived).

- [ ] **Step 6: Commit**

```bash
git add src/state/appStore.ts src/canvas/FlowCanvas.tsx src/shortcuts/keymap.ts src/styles.css src/canvas/nodes/AssetNode.tsx src/canvas/nodes/GenVideoNode.tsx
git commit -m "phase-0: remove inspector/frame-dock state from appStore (readers died with RightPanel/LeftPanel/GalleryDock; keep hover+inspectorW which are live)"
```

---

### Task 6: Cosmetic follow-through — orphan CSS blocks and README feature rows (P0.2 part 5)

**Files:**
- Modify: `src/styles.css`, `README.md:38-52`

**Interfaces:** none.

- [ ] **Step 1: Find orphan CSS classes with a grep-before-delete loop (the test)**

```bash
for c in gdock gallery- gen-node gen-head gen-well gen-foot gen-run gen-chips plus-btn panel-edge-tab fg- node-editor fd- mp-; do
  echo "== .$c  css:$(grep -c "\.$c" src/styles.css)  tsx:$(grep -rn "\"$c\|'$c\| $c" src --include=*.tsx | wc -l)"; done
```
Expected: classes with `tsx:0` are orphans. **Do not** remove `.fd-hole`, `.edit-stage`, `.fact-prompt`, `.lib-details` or any class whose `tsx` count is > 0 (several are shared with live Library code) — check each `mp-`/`fd-` hit individually.

- [ ] **Step 2: Delete only the rule blocks whose classes scored `tsx:0`**

Edit `src/styles.css` block by block (each block starts with a `/* … */` comment or a blank line). After every few deletions run `npm run dev` and eyeball the canvas, library, docs and prompts tabs — a wrongly removed shared rule shows up immediately as broken layout.

- [ ] **Step 3: Rewrite the README rows that describe deleted components**

In `README.md` "What's inside" table (lines 38–52): delete the rows for **Right panel (Preview / Metadata)** (RightPanel), **Left panel shell** (LeftPanel), **Hover a card ⇒ floating muted preview** (HoverPreview), **Double-click ⇒ player modal** (PlayerModal); change the "+ button (middle-right)" row (PlusButton) to describe the live path: right-click an image → *→ Video gen · START/END frame / ingredient* (`FlowCanvas.tsx` context menu, `spawnGens.ts`); change the two rows crediting `src/gen/imageGenFeature.ts` to `src/gen/genFeature.ts`. Add one row: "Double-click any ready card → clip editor docked over the canvas (`openMediaEditor.ts`, `LibraryEditor`)".

- [ ] **Step 4: Gate + visual smoke, commit**

Run: `npm run check` → PASS. Visual: all five views render as before.
```bash
git add src/styles.css README.md
git commit -m "phase-0: prune orphan CSS for deleted components; README feature table matches the live UI"
```

---

### Task 7: Remove ClipPilot from source and README; fix dangling doc links (P0.3)

**Files:**
- Modify: `src/main.tsx:1-4`, `src/BrollCanvasApp.tsx:1-6,37-40`, `src/storage/storage.ts:1-6,102`, `src/storage/migrations.ts:1-5`, `src/types.ts:149`, `README.md:3,73,204-206`

**Interfaces:** none (comments and prose only). The `storage` prop on `BrollCanvasApp` stays.

Note: `docs/MERGE_CONTRACT.md`, `docs/CODE_TOUR.md`, `docs/LIBRARY_FORMAT.md` no longer exist in the tree — the spec's "delete MERGE_CONTRACT.md" is already done; what remains is the wording and the dangling links.

- [ ] **Step 1: The test — the scoped, case-insensitive grep**

```bash
grep -rniE "clippilot|merge[ _-]?(contract|surface)" src README.md
```
Expected (before): hits at `src/main.tsx:3`, `src/BrollCanvasApp.tsx:2,3,4,38`, `src/storage/storage.ts:3,5,102`, `src/storage/migrations.ts:4`, `src/types.ts:149`, `README.md:3,73,204-206` (roughly — the numbers may have shifted by a line after Task 5).

- [ ] **Step 2: Rewrite each comment**

`src/main.tsx` header:
```ts
/**
 * Standalone entry point. Deliberately tiny: the whole app lives in
 * <BrollCanvasApp/> so it can be mounted by tests (or a future host shell)
 * with a different StorageAdapter.
 */
```
`src/BrollCanvasApp.tsx` header + prop doc:
```ts
/**
 * The whole app as ONE mountable component. The standalone entry (main.tsx)
 * renders it with defaults; tests and future alternate backends can pass
 * their own StorageAdapter through the `storage` prop.
 */
…
export interface BrollCanvasAppProps {
  /** Optional storage override — test injection / future alternate backends. */
  storage?: StorageAdapter;
}
```
`src/storage/storage.ts` header + line 102:
```ts
/**
 * Storage lives behind one small interface. The standalone app uses the
 * IndexedDB adapter below; an alternate backend (project folders on disk,
 * a server) implements the same nine methods and is passed to
 * <BrollCanvasApp storage={…}/> — nothing else changes.
 */
…
/** Called once at startup (or by a host that supplies its own adapter). */
```
`src/storage/migrations.ts` header (also fixes the stale "v1 no-op" claim):
```ts
/**
 * Canvas documents carry a schemaVersion so shape changes can migrate old
 * saves instead of breaking them. Today: any doc whose version differs is
 * stamped to SCHEMA_VERSION, then the unconditional normalizations below run
 * (generator widths, zIndex reset, interrupted generations → failed, result
 * seq fill, edge defaults). Version-gated steps slot in at the marked line.
 */
```
`src/types.ts:149`:
```ts
  /** Content hash for dedupe/provenance (Media Plane, Phase 5/12). Unused today. */
```
`README.md`: line 3 — drop the sentence "designed from day one to become the B-Roll tab inside ClipPilot (see `docs/MERGE_CONTRACT.md`)"; line 73 — drop the "(ClipPilot merge swaps that adapter)" clause, say "a swappable `StorageAdapter`"; Docs section (204–206) — keep only the `docs/architecture/00-START-HERE.md` bullet and add `docs/BCV_PLATFORM_PROMPT.md — the platform-conversion work order`.

- [ ] **Step 3: Gate (grep + check)**

```bash
grep -rniE "clippilot|merge[ _-]?(contract|surface)" src README.md; echo "hits above (expect none)"
npm run check
```
Expected: no grep output; check PASS.

- [ ] **Step 4: Commit**

```bash
git add src/main.tsx src/BrollCanvasApp.tsx src/storage/storage.ts src/storage/migrations.ts src/types.ts README.md
git commit -m "phase-0: remove ClipPilot/merge-contract wording from source and README (StorageAdapter rationale is now 'alternate backends')"
```

---

### Task 8: Guide currency sweep + seed chapter 17 (P0.3 docs half, P0.4.4)

**Files:**
- Create: `docs/architecture/17-kernel-and-plugins.md`
- Modify: `docs/architecture/00-START-HERE.md` … `16-glossary.md` (every chapter that cites a deleted file or ClipPilot)

**Interfaces:**
- Produces: the Migration log + Decision log that every later phase appends to.

- [ ] **Step 1: Build the hit lists (the test — both must end empty)**

```bash
cd docs/architecture
grep -rniE "clippilot|merge[ _-]?(contract|surface)" . | cut -d: -f1 | sort | uniq -c
grep -rnE "NodeEditor|SourceEditor|PlayerModal|LeftPanel|RightPanel|HoverPreview|GalleryDock|GalleryView|galleryMedia|TerminalDrawer|GenNode\.tsx|PlusButton|FrameGallery|MediaPreview|imageGenFeature|MERGE_CONTRACT|CODE_TOUR|LIBRARY_FORMAT" . | cut -d: -f1 | sort | uniq -c
```
Expected (before): ClipPilot in 11 chapters (00,01,02,03,04,06,08,11,12,14,15 — 38 hits); deleted-file mentions in 15 chapters (heaviest: 13 GalleryDock/GalleryView ≈ 42, 03 RightPanel/galleryMedia ≈ 34, 12 SourceEditor/FrameGallery/MediaPreview ≈ 25, 10 imageGenFeature/PlusButton ≈ 25, 05 §5.14 GenNode and §5.15 PlusButton whole sections).

- [ ] **Step 2: Edit chapter by chapter, using one rule per kind of mention**

- A mention that *explains a live mechanism by way of a now-deleted file* (e.g. "the inspector opens on double-click — RightPanel"): rewrite to the live mechanism (`openMediaEditor` → `LibraryEditor`).
- A section that *only* describes a deleted file (05 §5.14 GenNode, 05 §5.15 PlusButton, 06's RightPanel/LeftPanel/HoverPreview/PlayerModal/NodeEditor/GalleryDock subsections, 13's GalleryView/GalleryDock subsections, 12's SourceEditor/FrameGallery/MediaPreview subsections, 09's TerminalDrawer subsection, 10's imageGenFeature parts): replace the section body with one line: "*Removed in Phase 0 (unmounted leftover). See the Migration log in chapter 17.*" — keep the heading so cross-references still resolve.
- A "dead code / leftover" gotcha in §8 that says a file is unmounted: change to past tense ("was removed in Phase 0").
- ClipPilot/merge-contract rationale for `StorageAdapter`, `BrollCanvasApp`, `main.tsx`: rewrite as "alternate backends / host shells" (same wording as Task 7). Delete 04 §5(e) "What swappable buys — the ClipPilot merge contract" and 15's "Pattern 2 — the merge contract" paragraphs (they quote a document that no longer exists).
- Dangling links to `../MERGE_CONTRACT.md`, `../CODE_TOUR.md`, `../LIBRARY_FORMAT.md` (00-START-HERE.md:51-53, 01:274, and the gotchas at 02:657, 03:452/553/628/671, 04:576/798, 05:397, 08:439, 14:702, 15:564): remove the link; where the gotcha said "CODE_TOUR claims X, code does Y", keep the code fact and drop the CODE_TOUR half.
- 04's appStore field table (:390-413): delete the rows for the removed fields/actions; note `HoverTarget` is now `{ nodeId }`.
- 04's "everything the app saves" table: keep the `broll-gallery` row but state "written only by the deprecated `useGallery.publish`; no reader UI; deleted once per machine by the library migration".
- 03's Tauri call-site table: drop the `RightPanel.tsx` and `galleryMedia.ts` rows (their `@tauri-apps` imports are gone) and update the count sentence (16 sites → recount with `grep -rn "@tauri-apps" src | wc -l`).
- 07's master table: mark doorway 6 (PlusButton) as removed; doorway 12d (`takeScreenshot`) unchanged.
- 16 glossary: no term removals needed; adjust the "ClipPilot" mention in the `StorageAdapter`/`vertical slice` lines if present.

- [ ] **Step 3: Create `docs/architecture/17-kernel-and-plugins.md`**

```markdown
# Chapter 17 — Kernel and plugins: migration log and decision log

> This chapter is written incrementally by every phase of docs/BCV_PLATFORM_PROMPT.md.
> **Migration log** = what changed in the tree and in persisted data, phase by phase.
> **Decision log** = every autonomous decision: date · decision · why · alternatives rejected.

## Migration log

### Phase 0 — Stabilize, de-ClipPilot, bootstrap self-management (2026-08-28)
- Repository initialized (`git init`, branch `main`); baseline commit taken before any change.
- Deleted 13 unmounted component files: NodeEditor, SourceEditor, PlayerModal (broke `tsc`), LeftPanel, RightPanel, HoverPreview, GalleryDock, GalleryView, TerminalDrawer, GenNode, PlusButton, FrameGallery, MediaPreview; plus `gallery/galleryMedia.ts` and `gen/imageGenFeature.ts` (+ its duplicate test). Test count 107 → 102.
- `assignFrame`, `assignFrameFromSpec`, `FrameSpec` moved verbatim to `src/canvas/frameAssign.ts`.
- `src/preview/displayable.ts` reduced to `isDisplayable`.
- `appStore` lost `galleryDockOpen`, `leftOpen`, `rightOpen`, `inspectorNodeId`, `rightTab` and their actions; `HoverTarget` is `{ nodeId }`.
- "Make available globally" context-menu item removed; `useGallery.publish` marked DEPRECATED.
- ClipPilot / merge-contract wording removed from source, README and this guide.
- Added: `npm run check`, husky pre-commit, `CLAUDE.md`, `.claude/skills/{bcv-kernel,bcv-plugin-author,bcv-docs,bcv-verify}`, `scripts/scaffold.mjs`, `scripts/verify.sh`, `CHANGELOG.md`.
- Persisted data: unchanged. `SCHEMA_VERSION` stays 2.

## Decision log

| Date | Decision | Why | Alternatives rejected |
|---|---|---|---|
| 2026-08-28 | Put the tree under git (`git init -b main`) as Phase 0 step 0; commit `a.json` as-is | The whole plan assumes commits and a pre-commit hook; `a.json` is a sample export referenced by guide chapters 02/03/12 | Moving `a.json` to `docs/examples/` (would break three chapter links for no gain) |
| 2026-08-28 | `npm run check` added before P0.1, not in P0.4 | Standing instruction §0.3 says "run `npm run check` continuously" — it must exist from the first edit | — |
| 2026-08-28 | Pre-commit hook via husky v9 (`.husky/pre-commit` runs `npm run check`) | Versioned, survives clones, works with Git for Windows' sh | Hand-written `.git/hooks/pre-commit` (unversioned, silently lost on re-clone) |
| 2026-08-28 | Remove the "Make available globally" menu item; keep `useGallery.publish` (deprecated) and `galleryStore.ts` | The item wrote into `broll-gallery`, which no UI reads and which the library migration deletes — a user-facing no-op; `canvasImages` is still imported by a test | Deleting `galleryStore.ts` (breaks `tests/batchOps.test.ts`); leaving the dead-end button |
| 2026-08-28 | Keep `newGenFromImage` / `newVideoFromMedia` in `genFeature.ts` with no UI caller | `tests/genFeature.test.ts` imports `newVideoFromMedia`; Phase 2 exposes both as `gen.newGeneratorFrom` | Deleting them and porting the test |
| 2026-08-28 | `spawnGens.ts` wrong model ids NOT fixed in Phase 0 | The spec assigns it to P2.3, and the fix touches which wire model a spawned generator runs (§0 item 5 territory) | Fixing now |
| 2026-08-28 | ClipPilot gate scoped to `src/`, `README.md`, `docs/architecture/` (case-insensitive) | `docs/BCV_PLATFORM_PROMPT.md` and `docs/BCV_PREFLIGHT.md` must mention ClipPilot; the original pattern was case-sensitive and missed `migrations.ts:4` | Grepping all of `docs/` (unsatisfiable) |
| 2026-08-28 | `scripts/verify.sh` runs under Git Bash (present on this machine via Git for Windows) | Matches the spec's file name; husky hooks run in the same sh | A Node `.mjs` verify script (fine too; revisit if a contributor lacks Git Bash) |
```

- [ ] **Step 4: Re-run both greps (must be empty), link-check, commit**

```bash
cd docs/architecture
grep -rniE "clippilot|merge[ _-]?(contract|surface)" . ; echo "(expect nothing above)"
grep -rnE "NodeEditor|SourceEditor|PlayerModal|LeftPanel|RightPanel|HoverPreview|GalleryDock|GalleryView|galleryMedia|TerminalDrawer|GenNode\.tsx|PlusButton|FrameGallery|MediaPreview|imageGenFeature|MERGE_CONTRACT|CODE_TOUR|LIBRARY_FORMAT" . | grep -v "17-kernel-and-plugins.md" | grep -viE "removed in phase 0|was removed|retired|moved verbatim|phase 0"; echo "(expect nothing above except historical notes)"
cd ../.. && node "C:/Users/Nimra/AppData/Local/Temp/claude/c--Users-Nimra-Desktop-B-Roll-Software-New-folder/a6c4d5b1-3848-4bd8-aaa4-8f99ff5d2f68/scratchpad/checklinks.mjs" docs/architecture
```
Expected: greps print nothing (or only lines that say the file was removed); link checker reports `0 broken` (deleted files must no longer be linked; `frameAssign.ts` links must point at the new file).

```bash
git add docs/architecture
git commit -m "phase-0: guide currency sweep for deleted files + ClipPilot; seed chapter 17 migration/decision logs"
```

---

### Task 9: `CLAUDE.md` (P0.4.1)

**Files:**
- Create: `CLAUDE.md`

- [ ] **Step 1: Write it — spec Appendix A verbatim, with the one known citation fix (`§0.5` → `§0 item 5`)**

```markdown
# Working agreements for Claude Code in this repo
- Read docs/architecture/00-START-HERE.md and docs/BCV_PLATFORM_PROMPT.md before
  structural work. Guide is dated 2026-08-22; code wins over docs.
- Gates: `npm run check` before every commit; `npm run build` before ending a
  session. Vitest is Node — kernel code never touches DOM/Tauri directly.
- After Phase 2: ALL user-initiated mutations go through dispatch(). New user
  actions = commands with zod schemas. After Phase 5: media moves as
  MediaHandles only — bytes are written once; events/commands never carry
  Blobs; nothing fetch()es whole media for display.
- Plugins sign the citizenship contract: pluginId-stamped logs, kernel-guaranteed
  run status, docs/index.md in Agent-Skills format. Use the bcv-plugin-author
  skill's scaffold for every new plugin.
- Undo: one user action = one snapshot; background patches never snapshot.
- Persistence: saved-shape changes bump SCHEMA_VERSION with migration + test in the
  same commit. Never delete user data.
- Ask first: WIRE_MODEL / flowConfig.testMode / FlowPilot wire changes; data
  deletion; security posture (ACL, gateway auth, secrets); new dependencies beyond
  the prompt's list; changing an invariant; skipping a gate (spec §0 item 5 and
  §0.1). Decide everything else yourself and record it in the decision log
  (docs/architecture/17-kernel-and-plugins.md).
- Keep current, unprompted, every phase: docs/architecture, docs/handbook, the Docs
  Hub content, .claude/skills (run scripts/sync-skills.mjs once it exists), this file.
- Small commits: `phase-N: <what> (<why>)`.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md && git commit -m "phase-0: add CLAUDE.md working agreements (spec Appendix A)"
```

---

### Task 10: The four project skills + `scripts/scaffold.mjs` + `scripts/verify.sh` (P0.4.2)

**Files:**
- Create: `.claude/skills/bcv-kernel/SKILL.md`, `.claude/skills/bcv-kernel/references/invariants.md`, `.claude/skills/bcv-kernel/references/corner-cases.md`, `.claude/skills/bcv-plugin-author/SKILL.md`, `.claude/skills/bcv-plugin-author/references/manifest.md`, `.claude/skills/bcv-docs/SKILL.md`, `.claude/skills/bcv-verify/SKILL.md`, `scripts/scaffold.mjs`, `scripts/verify.sh`

**Interfaces:**
- Produces: `node scripts/scaffold.mjs <plugin-id> "<Plugin Name>"` → creates `src/plugins/<id>/{manifest.ts,docs/index.md,index.ts}` and `tests/plugin-<id>.test.ts`; `bash scripts/verify.sh` → runs check + build and prints PASS/FAIL.

- [ ] **Step 1: Write `scripts/verify.sh` (the gate runner) and test it**

```sh
#!/usr/bin/env bash
# Phase gate: type-check + unit tests + production bundle. Exit non-zero on any failure.
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== npm run check"; npm run check
echo "== npm run build"; npm run build
echo "== ClipPilot gate (must be empty)"
if grep -rniE "clippilot|merge[ _-]?(contract|surface)" src README.md docs/architecture; then echo "FAIL: ClipPilot mentions remain"; exit 1; fi
echo "PASS: gate green"
```
Run: `bash scripts/verify.sh` → ends with `PASS: gate green`.

- [ ] **Step 2: Write `scripts/scaffold.mjs` and test it on a throwaway id**

```js
#!/usr/bin/env node
// Stamps a plugin skeleton: manifest, docs/index.md (Agent-Skills frontmatter), entry, test.
// Usage: node scripts/scaffold.mjs <plugin-id> "<Plugin Name>"
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const [id, name = id] = process.argv.slice(2);
if (!id || !/^[a-z][a-z0-9-]*$/.test(id)) { console.error("usage: scaffold.mjs <plugin-id (kebab-case)> \"<Plugin Name>\""); process.exit(1); }
const root = join(process.cwd(), "src", "plugins", id);
if (existsSync(root)) { console.error(`refusing: ${root} exists`); process.exit(1); }
mkdirSync(join(root, "docs"), { recursive: true });
writeFileSync(join(root, "manifest.ts"), `// Plugin manifest for "${name}". Validated by the kernel (zod) from Phase 1 on.
export const manifest = {
  id: "${id}",
  name: "${name}",
  version: "0.1.0",
  apiVersion: 1,
  trust: "core",
  contributes: { docs: { entry: "docs/index.md", title: "${name}" } },
} as const;
`);
writeFileSync(join(root, "index.ts"), `import { manifest } from "./manifest";
/** Activation entry — receives the PluginContext from Phase 7 on. */
export function activate(): void {}
export { manifest };
`);
writeFileSync(join(root, "docs", "index.md"), `---
name: bcv-plugin-${id}
description: Explains what the ${name} plugin contributes (tabs, node types, commands, settings) and how to extend it; use when working under src/plugins/${id}/.
---

# ${name}

## What it contributes
- (fill in)

## How to extend it
- (fill in)
`);
writeFileSync(join(process.cwd(), "tests", `plugin-${id}.test.ts`), `import { describe, it, expect } from "vitest";
import { manifest } from "../src/plugins/${id}/manifest";

describe("plugin ${id}", () => {
  it("has a well-formed manifest", () => {
    expect(manifest.id).toBe("${id}");
    expect(manifest.apiVersion).toBe(1);
    expect(manifest.contributes.docs.entry).toBe("docs/index.md");
  });
});
`);
console.log(`scaffolded src/plugins/${id}/ and tests/plugin-${id}.test.ts`);
```
Test: `node scripts/scaffold.mjs zz-scratch "Scratch"` → prints `scaffolded …`; `npm run check` → PASS with 103 tests (the new one); then remove the scratch: `rm -rf src/plugins/zz-scratch tests/plugin-zz-scratch.test.ts` and confirm `npm run check` is back to 102.

- [ ] **Step 3: Write the four `SKILL.md` files (frontmatter `name` + third-person `description` = trigger; lean body; depth in `references/`)**

`.claude/skills/bcv-kernel/SKILL.md`
```markdown
---
name: bcv-kernel
description: Guards the B-Roll Canvas kernel rules — invariants I1–I14, "commands are the only user-initiated mutation path", one snapshot per user action, media as handles — for any work under src/kernel/, src/state/, or the controller.
---

# bcv-kernel

Read before touching `src/kernel/**`, `src/state/**`, `src/storage/**`.

## The five rules
1. Components read stores and call actions/commands; they never touch storage or Tauri.
2. One user action = one undo snapshot; hydration and status patches never snapshot (`mutate(fn,{snapshot:false})`, `updateNodeData`).
3. Every persisted-worthy change bumps `rev`; autosave is the only writer of canvases (500 ms, `s.id` gate).
4. Persisted-shape change ⇒ bump `SCHEMA_VERSION` + migration + test in the same commit.
5. Kernel code (`src/kernel/`) imports no React, no `@xyflow/react`, no `@tauri-apps/*`, no slice stores — inject probes/adapters instead.

## Checklists
- Invariants: `references/invariants.md` (I1–I14 with the grep/test that proves each).
- Corner cases: `references/corner-cases.md` (ledger C1–C30 distilled to "what to check").
- Gate: run `bash scripts/verify.sh` before claiming done.
```
`references/invariants.md` — copy the spec's §1 table (I1–I14) verbatim, adding one line under each with the exact command that checks it today (e.g. I3 → `npx tsc --noEmit`; I4 → `npx vitest run`; I9 → `grep -rn "<video" src --include=*.tsx` must list only AssetNode/GenVideoNode/Fullscreen/LibraryView/DocsView sites).
`references/corner-cases.md` — copy the spec's ledger C1–C30 verbatim.

`.claude/skills/bcv-plugin-author/SKILL.md`
```markdown
---
name: bcv-plugin-author
description: Creates or extends a B-Roll Canvas plugin (tab, node type, data type, theme, settings, docs) using the manifest spec, the citizenship contract and the docs-as-skills format; use when asked to add a plugin, node, tab or theme.
---

# bcv-plugin-author

1. Scaffold: `node scripts/scaffold.mjs <id> "<Name>"` (creates manifest, docs/index.md with frontmatter, entry, test).
2. Fill the manifest per `references/manifest.md` (contribution points; zod-validated from Phase 1).
3. Citizenship contract (from Phase 7): log via `ctx.log` only; every unit of work is a run via `ctx.runs.start`; ship `docs/index.md`.
4. Docs-as-skills format: frontmatter `name` + third-person `description` that reads as a trigger; plain Markdown body; `references/` for depth. The same folder is mirrored into `.claude/skills/` by `scripts/sync-skills.mjs` (Phase 8).
5. Run `bash scripts/verify.sh`.
```
`references/manifest.md` — copy spec P1.6 (`DataTypeManifest`, `PortSpec`, `NodeTypeManifest`, `SettingSpec`, `DocsManifest`, `PluginManifest`) verbatim, marked "shape lands in Phase 1".

`.claude/skills/bcv-docs/SKILL.md`
```markdown
---
name: bcv-docs
description: Keeps B-Roll Canvas documentation current — which architecture chapter owns which folder, how to log migrations and decisions in chapter 17, glossary rules, Docs Hub registration; use for any documentation change.
---

# bcv-docs

- Chapter ownership: folder map in `docs/architecture/01-the-big-picture.md` §5. Touch a folder ⇒ update its chapter (line links included).
- Every autonomous decision ⇒ one row in `docs/architecture/17-kernel-and-plugins.md` Decision log (date · decision · why · rejected alternatives). Every tree/data change ⇒ Migration log bullet.
- Glossary (`16-glossary.md`): one line per term, alphabetical, chapter refs in parentheses.
- Style: simple words, define terms inline, clickable `../../src/...#Lnn` links, ASCII diagrams in fenced blocks.
- Link check: `node <scratchpad>/checklinks.mjs docs/architecture` (copy the script into `scripts/checklinks.mjs` the first time you need it).
```
`.claude/skills/bcv-verify/SKILL.md`
```markdown
---
name: bcv-verify
description: Runs the B-Roll Canvas phase gate and smoke checklists (type-check, tests, build, ClipPilot grep, Chrome and Tauri smokes) before any claim of "done", "verified" or "gate green".
---

# bcv-verify

1. `bash scripts/verify.sh` — must end with `PASS: gate green`.
2. Chrome smoke (`npm run dev`): open a project → drop an image → placeholder Run → Ctrl+Z → Ctrl+V → visit every tab twice → reload → data intact.
3. Tauri smoke (`npm run tauri dev`) when Rust/platform was touched: OS drop, Import picker, hover playback.
4. Phase-specific grep audits and instrumentation numbers from the phase section of `docs/BCV_PLATFORM_PROMPT.md`.
5. Paste the evidence (command output) into the report; never assert green without it.
```

- [ ] **Step 4: Prove the skills are discoverable and commit**

Run: `ls .claude/skills/*/SKILL.md` → four files; `head -4 .claude/skills/*/SKILL.md` → each has `name:` and `description:`; `bash scripts/verify.sh` → PASS.
```bash
git add .claude scripts && git commit -m "phase-0: add four project skills + scaffold/verify scripts (self-management bootstrap)"
```

---

### Task 11: Pre-commit hook with husky (P0.4.3)

**Files:**
- Modify: `package.json` (devDependency `husky`, script `prepare`)
- Create: `.husky/pre-commit`

**Interfaces:**
- Produces: every `git commit` runs `npm run check`; a red check aborts the commit.

- [ ] **Step 1: Install and initialize**

```bash
npm install --save-dev husky
npx husky init
```
Expected: `.husky/pre-commit` created (default content `npm test`), `"prepare": "husky"` added to scripts.

- [ ] **Step 2: Make the hook run the gate**

Overwrite `.husky/pre-commit` with:
```sh
npm run check
```

- [ ] **Step 3: Test the hook both ways**

Negative: temporarily add `const x: number = "no";` to `src/utils/ids.ts`, run `git add -A && git commit -m "hook test"` → expected: tsc error printed, commit aborted. Revert the line (`git checkout -- src/utils/ids.ts`).
Positive: `git add -A && git commit -m "phase-0: husky pre-commit runs npm run check (gate holds deterministically)"` → expected: check runs (102 tests) and the commit lands.

---

### Task 12: Phase gate, smokes, and close-out

**Files:**
- Modify: `CHANGELOG.md`, `docs/architecture/17-kernel-and-plugins.md` (if any decision was made during smokes)

- [ ] **Step 1: The full gate**

```bash
bash scripts/verify.sh
git status --short   # expect clean
```
Expected: `PASS: gate green`; 102 tests; `dist/` built; grep empty.

- [ ] **Step 2: Chrome smoke (I1)**

`npm run dev` → http://localhost:5173: create/open a project → drop an image file → click **Run** on an image generator (engine chip in the Terminal header set to *placeholder* so no FlowPilot is needed) → cards appear and fill → Ctrl+Z → Ctrl+Shift+Z → Ctrl+C / Ctrl+V a card → visit Documents, Prompts, Library, Settings, back to Canvas → reload → everything still there. No console errors.

- [ ] **Step 3: Tauri smoke (I2)**

`npm run tauri dev` → drop a video from Explorer onto the window → poster appears → hover plays inline → Import picker works.

- [ ] **Step 4: Close-out**

Append to `CHANGELOG.md` under Phase 0 the bullets from the chapter 17 migration log (short form). Confirm chapter 17's decision log has every decision made in Tasks 0–11. Commit:
```bash
git add CHANGELOG.md docs/architecture/17-kernel-and-plugins.md
git commit -m "phase-0: gate evidence + changelog (phase complete)"
git log --oneline | head -15
```
Expected: ~13 `phase-0:` commits on `main`. Do **not** start Phase 1 in this session.

---

## Self-review against the spec (done while writing)

- P0.1 → Task 1. P0.2 → Tasks 2, 3, 4, 5, 6 (with the pre-flight corrections: `FrameSpec` moves too; `tests/batchOps.test.ts` is an importer; the file is `docs/FrameGallery.tsx`; `galleryMedia.ts` and `displayable.ts` orphans; `leftOpen`/`rightOpen` have live touches; `hover` and `inspectorW` stay). P0.3 → Tasks 7, 8 (MERGE_CONTRACT/CODE_TOUR already absent; gate scoped and case-insensitive; 38 guide hits budgeted). P0.4.1 → Task 9. P0.4.2 → Task 10. P0.4.3 → Task 11 (+ `check` moved to Task 0). P0.4.4 → Task 8. Gate → Task 12.
- Blocker resolved by Task 0 (git). No placeholders: every code step shows the code or the exact lines to paste; the only "paste from" instruction (Task 2) names exact line ranges of a file that exists today.
- Names consistent across tasks: `frameAssign.ts` exports `assignFrame`, `assignFrameFromSpec`, `FrameSpec`; `npm run check`; `scripts/verify.sh`; `scripts/scaffold.mjs`; chapter `17-kernel-and-plugins.md`.
