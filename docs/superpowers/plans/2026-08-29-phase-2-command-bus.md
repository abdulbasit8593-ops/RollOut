# Phase 2 — The command bus — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every user-initiated mutation of the app goes through one kernel function, `dispatch(name, params)`, which validates the call, guards it, runs the existing doorway function unchanged, records it in an action log, and reports success or failure as a value — and the keyboard, the new `Ctrl+K` palette and a Terminal "Actions" chip all prove the registry is complete.

**Architecture:** A DOM-free kernel module (`src/kernel/commands/`) holds the registry, the dispatch pipeline and a 200-entry ring log; it never reads a store — app code injects four hooks (availability probes, the undo snapshot, an event stub, a terminal logger). An app-side folder (`src/commands/`) registers ~45 `CommandSpec`s whose handlers are one-line wrappers over today's functions ("bodies move, they do not change"); UI files stop importing doorway functions and call `dispatch` instead. `keymap.ts` dispatches by name and therefore imports nothing but the bus, so `tests/keymap.test.ts` stays Node-safe.

**Tech Stack:** TypeScript 5.9 strict, zod 4.5 (already a dependency), vitest 4 (Node env, `fake-indexeddb`), React 19 for the two new UI pieces, existing zustand stores. No new dependencies.

**Spec:** [docs/BCV_PLATFORM_PROMPT.md](../../BCV_PLATFORM_PROMPT.md) — "Phase 2 — The command bus" (P2.1–P2.6, v2.1) + §1 invariants + §4 conventions. Pre-flight facts: [docs/BCV_PREFLIGHT.md](../../BCV_PREFLIGHT.md) §B2. Signature harvest (2026-08-29, three agents; every line number below was re-verified against `main` at `431ba18`): `genFeature.ts` shifted +1 from `:603` on (`toggleLike :678`, `togglePick :685`, `expandBatch :693`, `recollapseBatch :696`, `deleteUnpicked :701`, `expandStackFor :717`, `newGenFromImage :752`, `newVideoFromMedia :765`, `rearrange :826`, its snapshot `:841`); `LibraryView.takeScreenshot` node-insert is `:655-696`, `buildDocCanvases` `:272`, `KEY_ACTIONS` canvas ids `keymap.ts:232-234`; everything else the spec cites is exact.

## Global Constraints

- **Kernel folder rule (§4)** — `src/kernel/**` imports no `react`, `@xyflow/react`, `@tauri-apps/*`, `zustand`, nor any slice folder; enforced by `tests/kernelImports.test.ts` (this phase adds `commands` to its `SLICES` set). The bus therefore never imports `canvasStore`/`useProjects`; probes are injected (`bus.setHooks`).
- **Bodies move, they do not change** (P2.3). Handlers call today's functions. The four deliberate exceptions are listed under *Decisions needing your go* and each carries a test.
- **One user action = one snapshot** (I5). Every wrapped doorway registers `undo:"internal"` (it snapshots itself) or `"none"`; `"boundary"` is reserved for brand-new handlers. The double-snapshot guard warns only inside the synchronous window of a `boundary` command, so the settle-time `rearrange` snapshot (genFeature.ts:249-252 / :319-322 → :841) never trips it.
- **I12 scope** — user-initiated doorways go through `dispatch()`. Exempt and staying direct: `hydrateAsset`, status/progress `updateNodeData` (genFeature.ts:227/233/244/296/305/314/529/682/689/775), layout `mutate({snapshot:false})`, `onNodesChange`/`onEdgesChange`/`setViewport` per pointer move, selection-only mutates (FlowCanvas.tsx:270-273, :304-307, :377-380; LinesNav.tsx:22), drag-start snapshots (FlowCanvas.tsx:498, :503), `openMediaEditor.ts:94` stamp, TextNode per-keystroke `updateNodeData` (TextNode.tsx:35), the generation jobs' own writes, `useApp` pure-UI state (`setRenamingNode`, `setFullscreen`, `openPromptPicker`, `setPromptAppend`, `setLibOpen`, `setSpaceHeld`, `openCtxMenu`).
- **Money paths untouched** — no edits under `src/gen/flow/`, no `WIRE_MODEL`, no `testMode`. `system.status` only *reads* `getEngineMode()` and `getFlowConfig().testMode`.
- **Persisted shape** — `SCHEMA_VERSION` 3 → **4** (edge `data.slot` normalization) with migration + test in the same commit (I7, C21). Nothing else in the saved shape changes. (User data was deleted at the user's request before this phase — chapter 17 decision log — so no live migration is exercised; the fixture tests are the proof.)
- **Tests never weaken** (I4): `history.test.ts`, `flowEngine.test.ts`, `keymap.test.ts` stay green with their assertions intact; new tests only add.
- **Every zod field `.describe()`d**; `describeCommand` must succeed for every registered command (a test walks them).
- **Commit format** `phase-2: <what> (<why>)`; the husky hook runs `npm run check` on every commit; gate = `bash scripts/verify.sh` → `PASS: gate green`.
- **Node-safety of the keymap** — `src/canvas/mouseTracker.ts` (window listener at import) is imported only by `useShortcuts.ts`; `keymap.ts` imports the bus and `useApp` (read-only), never `src/commands/`.
- **Chapter 17** gets a decision-log row for every autonomous choice below and a Phase 2 migration-log section; guide chapters 04, 07, 09, 15, 16 and the handbook are updated in Task 11 (I14).

## Decisions needing your go (each is a small, tested behaviour change; veto any)

| # | Decision | Why |
| --- | --- | --- |
| D1 | `workspace.deleteCanvas {mode:"safe"}` **refuses** (`SINGLE_CANVAS`) when the active project has one canvas, instead of silently purging; and `deleteActiveCanvas` picks its neighbours **inside the active project** (today it uses the global index, so safe-delete can merge nodes into *another project's* canvas and then open that foreign canvas — harvest finding). | A silent purge is data loss; a cross-project merge is a bug an agent would hit on its first call. ~10 body lines, one controller test. |
| D2 | Spawned "→ Video gen · ingredient" generators are born with `mode:"ingredients"` (frame spawns keep `"frames"`). | The doorway's own label; today the card opens in frames mode with its ingredient edges on a ghosted handle (07 §5.5). Not a wire change (`spawnGens` never chose a model that reached the wire). |
| D3 | `prompts.pickForGenerator` writes through `commitPrompt` (undoable) instead of `updateNodeData`. | Picking a prompt overwrites the typed prompt; one Ctrl+Z should bring it back. One-word body change. |
| D4 | `KEY_ACTIONS` ids `canvas.delete/copy/paste` become the command names they trigger (`canvas.deleteSelection`, `canvas.copySelection`, `canvas.pasteGraph`); `useKeymap` migrates existing `bcv:keys` overrides once. `editor.*` ids stay (they are local transport keys, not commands). | Spec P2.4: align the namespaces. |
| D5 | Camera, tool and help keys become commands (`tool.set`, `view.fitAll`, `view.zoomToSelection`, `view.zoomIn/zoomOut/zoomTo`, `help.toggleCheatsheet`, `help.togglePalette`) rather than "staying direct". | The palette and agents then see the whole keymap; the spec offered either. |
| D6 | `Ctrl+K` opens the palette on **every** tab (handled before the canvas-only gate in `useShortcuts`, like Esc). | A palette that only works on one tab is not a palette. |
| D7 | `canvas.deleteEdge` deletes any edge by id (matches today's "Delete connection" menu, which ignores `deletable`); `NOT_FOUND` when the id is unknown (avoids the empty snapshot the body takes today). | Bodies move; the ✕-only-on-deletable rule stays a UI rule. |
| D8 | The action log records **every** command (including selection-only ones); the Actions chip shows them all, newest first. `terminal.clear` does not clear the action log. | C17: audit data lives in the action log; filtering is a UI concern for Phase 3's structured terminal. |
| D9 | `gen.run` returns `void` (no batch id) — Phase 4 turns runs into `RunRecord`s. `canvas.connect` returns `{ edgeId }` or fails `REJECTED` (the store's `onConnect` is silent, so the handler diffs `edges.length`). | Keeps bodies unchanged; gives agents the one signal they need. |
| D10 | The bus validates `spec.result` when given (`BAD_RESULT`) — catches our own wrong query shapes early. | Cheap; only queries declare results. |

If none are vetoed at "go", the plan executes as written and chapter 17 logs D1–D10.

## File map

| Action | Path | Responsibility |
| --- | --- | --- |
| create | `src/kernel/commands/actionLog.ts` | ring buffer (200) of `ActionEntry`, subscribe API |
| create | `src/kernel/commands/bus.ts` | registry, `dispatch` pipeline, `listCommands`, hooks, active-command flag, `noteSnapshot` guard, `closestNames` |
| create | `src/kernel/commands/index.ts` | barrel |
| create | `tests/actionLog.test.ts`, `tests/commandBus.test.ts` | kernel tests |
| modify | `tests/kernelImports.test.ts:15-17` | add `"commands"` to `SLICES` |
| modify | `src/state/canvasStore.ts` | export `defaultGenData(kind)`; add `reset()`; `snapshot()` calls `noteSnapshot()` |
| modify | `src/canvas/rfInstance.ts` | `clearRf()` |
| modify | `src/canvas/FlowCanvas.tsx` (onInit effect) | clear the instance on unmount |
| modify | `src/state/controller.ts:141-144, :194-230` | `leaveProject` resets the store; `deleteActiveCanvas` project-scoped neighbours (D1) |
| modify | `src/canvas/spawnGens.ts` | write `defaultGenData`, use `edgeRules.refEdge`, drop the dead spec blobs (P2.3) |
| modify | `src/storage/migrations.ts`, `src/types.ts:10` | v4: normalize `data.slot` `frameFirst→first`, `frameLast→last`, `ref→(removed)` |
| create | `tests/spawnGens.test.ts`; modify `tests/migrations.test.ts`, `tests/history.test.ts` | proofs |
| create | `src/library/canvasIn.ts` | `specOfItem`, `addItemToCanvas` (moved from ToolsRail), `placeScreenshotNode` (moved from LibraryView, `newId` — C18) |
| create | `src/prompts/applyPrompt.ts` | `applyPromptToGenerator(genId, text)` |
| modify | `src/docs/canvasBuilder.ts:230-282` | `upsertCanvas` returns the canvas id + live flag; `buildDocCanvasesReport` |
| create | `tests/controller.test.ts` | D1 proof (fake-indexeddb) |
| create | `src/commands/schemas.ts` | shared zod pieces (`PointSchema`, `FrameSpecSchema`, `DroppedFileSchema`, `GenParamsPatchSchema`, `CompactGraphSchema`) |
| create | `src/commands/graphView.ts` | pure `compactGraph(nodes, edges)` — the agent view with whitelisted `data` |
| create | `src/commands/hooks.ts` | `installBusHooks(bus)` — availability, snapshot, emit→terminal stub, log, context |
| create | `src/commands/defs/{canvas,gen,workspace,project,view,bridges,queries}.ts` | the registrations, one namespace per file |
| create | `src/commands/registerCore.ts` | `registerCoreCommands(bus?)` (idempotent per bus) |
| create | `src/commands/fuzzy.ts`, `src/commands/CommandPalette.tsx` | P2.5 |
| create | `src/terminal/ActionsPanel.tsx`; modify `src/terminal/TerminalPanel.tsx` | P2.6 |
| create | `tests/coreCommands.test.ts`, `tests/graphView.test.ts`, `tests/fuzzy.test.ts`, `tests/commandGate.test.ts` | registry completeness, compact graph, palette scoring, the P2 grep gate as a test |
| modify | `src/BrollCanvasApp.tsx`, `src/state/appStore.ts` | boot registration; `paletteOpen`/`togglePalette` |
| modify | UI call sites (Task 7): `DockBar.tsx`, `dockDrag.ts`, `FlowCanvas.tsx`, `edges/FlowEdge.tsx`, `nodes/{ImageGenNode,VideoGenNode,GenImageNode,GenVideoNode,AssetNode}.tsx`, `RenameBar.tsx`, `CanvasActions.tsx`, `TabsBar.tsx`, `TopBar.tsx`, `ToolsRail.tsx`, `LinesNav.tsx`, `clipboard.ts`, `prompts/PromptsView.tsx`, `prompts/PromptPicker.tsx`, `docs/DocsView.tsx`, `library/LibraryView.tsx`, `projects/ProjectGate.tsx` | dispatch instead of direct calls |
| modify | `src/shortcuts/keymap.ts`, `src/shortcuts/useShortcuts.ts`, `src/shortcuts/Cheatsheet.tsx`, `tests/keymap.test.ts` | P2.4 |
| modify | `src/styles.css` | `.palette*`, `.actions-*` rules |
| modify | `scripts/verify.sh` | Phase 2 grep gate |
| modify | docs: `docs/architecture/{04,07,09,15,16,17}`, `docs/handbook/{index,commands,command-catalog,errors}.md`, `.claude/skills/{bcv-kernel,bcv-plugin-author}/SKILL.md`, `CLAUDE.md`, `CHANGELOG.md` | I14 |

---

### Task 0: Kickoff commit (plan + the data-deletion record)

**Files:**
- Create: `docs/superpowers/plans/2026-08-29-phase-2-command-bus.md` (this file)
- Already modified (uncommitted): `docs/architecture/17-kernel-and-plugins.md:72` — the deletion-permission row now says *exercised*.

- [ ] **Step 1: Confirm the tree state**

Run: `git status --short`
Expected: exactly `M docs/architecture/17-kernel-and-plugins.md` and `?? docs/superpowers/plans/2026-08-29-phase-2-command-bus.md`.

- [ ] **Step 2: Commit**

```bash
git add docs/architecture/17-kernel-and-plugins.md docs/superpowers/plans/2026-08-29-phase-2-command-bus.md
git commit -m "phase-2: plan + record that the user's local projects were deleted on request (Phase 2 starts from an empty workspace)"
```

---

### Task 1: The action log (kernel)

**Files:**
- Create: `src/kernel/commands/actionLog.ts`
- Test: `tests/actionLog.test.ts`

**Interfaces:**
- Produces: `ActionEntry`, `ActionLog { append, entries, latest, subscribe, clear }`, `createActionLog(limit = 200)`, `ACTION_LOG_LIMIT`.

- [ ] **Step 1: Write the failing test**

```ts
// tests/actionLog.test.ts
import { describe, expect, it, vi } from "vitest";
import { ACTION_LOG_LIMIT, createActionLog, type ActionEntry } from "../src/kernel/commands/actionLog";

const entry = (i: number, ok = true): ActionEntry => ({
  id: `cmd_${i}`, name: "canvas.undo", source: "ui", ts: i, durationMs: 1, ok, undo: "none", params: {},
});

describe("action log", () => {
  it("keeps at most 200 entries, oldest dropped, newest last", () => {
    const log = createActionLog();
    for (let i = 0; i < ACTION_LOG_LIMIT + 5; i++) log.append(entry(i));
    expect(log.entries()).toHaveLength(ACTION_LOG_LIMIT);
    expect(log.entries()[0].id).toBe("cmd_5");
    expect(log.latest()?.id).toBe(`cmd_${ACTION_LOG_LIMIT + 4}`);
  });

  it("returns a stable array reference between appends (useSyncExternalStore contract) and notifies subscribers", () => {
    const log = createActionLog(3);
    const a = log.entries();
    expect(log.entries()).toBe(a);
    const fn = vi.fn();
    const off = log.subscribe(fn);
    log.append(entry(1));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(log.entries()).not.toBe(a);
    off();
    log.append(entry(2));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("records failures as entries too and clear() empties it", () => {
    const log = createActionLog();
    log.append({ ...entry(1, false), error: { code: "BAD_PARAMS", message: "nope" } });
    expect(log.latest()?.ok).toBe(false);
    expect(log.latest()?.error?.code).toBe("BAD_PARAMS");
    log.clear();
    expect(log.entries()).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run tests/actionLog.test.ts`
Expected: FAIL — cannot resolve `../src/kernel/commands/actionLog`.

- [ ] **Step 3: Implement**

```ts
// src/kernel/commands/actionLog.ts
/**
 * The action log: the last N commands the bus ran, successes AND failures,
 * in order. It is a kernel structure (audit data lives here, never only in
 * the Terminal — C17); the Terminal's "Actions" chip renders it. Plain data
 * only: params are the zod-parsed values, errors are KernelErrorLike.
 */
import type { CommandSource, UndoMode } from "../protocol/commands";
import type { KernelErrorLike } from "../protocol/errors";
import type { EventCtx } from "../protocol/events";

export interface ActionEntry {
  id: string;
  name: string;
  source: CommandSource;
  pluginId?: string;
  ts: number;
  durationMs: number;
  ok: boolean;
  error?: KernelErrorLike;
  undo: UndoMode;
  params: unknown;
  ctx?: EventCtx;
}

export const ACTION_LOG_LIMIT = 200;

export interface ActionLog {
  append(entry: ActionEntry): void;
  /** oldest → newest; the SAME array reference until the next change */
  entries(): readonly ActionEntry[];
  latest(): ActionEntry | undefined;
  subscribe(fn: () => void): () => void;
  clear(): void;
}

export function createActionLog(limit = ACTION_LOG_LIMIT): ActionLog {
  let list: readonly ActionEntry[] = [];
  const subs = new Set<() => void>();
  const notify = () => subs.forEach((fn) => fn());
  return {
    append(entry) {
      list = list.length >= limit ? [...list.slice(list.length - limit + 1), entry] : [...list, entry];
      notify();
    },
    entries: () => list,
    latest: () => list[list.length - 1],
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    clear() {
      list = [];
      notify();
    },
  };
}
```

- [ ] **Step 4: Run the test — PASS**

Run: `npx vitest run tests/actionLog.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/kernel/commands/actionLog.ts tests/actionLog.test.ts
git commit -m "phase-2: kernel action log, ring of 200 (audit data lives in the kernel, not the terminal — C17)"
```

---

### Task 2: The bus (kernel)

**Files:**
- Create: `src/kernel/commands/bus.ts`, `src/kernel/commands/index.ts`
- Modify: `tests/kernelImports.test.ts:15-17` (add `"commands"` to `SLICES`)
- Test: `tests/commandBus.test.ts`

**Interfaces:**
- Consumes: `CommandSpec`, `CommandResult`, `CommandSource`, `describeCommand`, `assertCommandName`, `AVAILABILITIES` from `../protocol/commands`; `KernelError`, `toKernelError`; `newId`, `ID_PREFIXES`; `EventCtx`, `EventName`; `createActionLog`.
- Produces:
  ```ts
  export interface BusHooks {
    availability(): { canvasOpen: boolean; projectOpen: boolean };
    snapshot(): void;
    emit(name: EventName, payload: unknown, ctx?: EventCtx): void;
    log(level: "debug" | "info" | "warn" | "error", tag: string, text: string, detail?: string): void;
    context(): EventCtx;                       // canvasId / projectId stamps for events + log entries
  }
  export interface CommandCtx {
    commandId: string; source: CommandSource; pluginId?: string; ctx: EventCtx;
    dispatch(name: string, params?: unknown): Promise<CommandResult>;   // child call, ctx.commandId = this command
    emit(name: EventName, payload: unknown): void;
    log(level: "debug" | "info" | "warn" | "error", text: string, detail?: string): void;
  }
  export type CommandHandler<P, R> = (params: P, ctx: CommandCtx) => R | Promise<R>;
  export interface DispatchOptions { source?: CommandSource; pluginId?: string; ctx?: EventCtx }
  export interface ActiveCommand { id: string; name: string; undo: UndoMode }
  export interface ListFilter { available?: boolean; agentVisible?: boolean; namespace?: string }
  export interface CommandBus {
    registerCommand<P, R>(spec: CommandSpec<P, R>, handler: CommandHandler<P, R>): () => void;   // returns unregister; throws COMMAND_EXISTS / BAD_COMMAND_NAME
    dispatch(name: string, params?: unknown, opts?: DispatchOptions): Promise<CommandResult>;  // never throws
    listCommands(filter?: ListFilter): CommandDescriptor[];
    getSpec(name: string): CommandSpec<unknown, unknown> | undefined;
    isAvailable(name: string): boolean;
    getActiveCommand(): ActiveCommand | null;
    setHooks(partial: Partial<BusHooks>): void;
    readonly actionLog: ActionLog;
  }
  export function createCommandBus(hooks?: Partial<BusHooks>): CommandBus;
  export const commandBus: CommandBus;          // the app singleton
  export const registerCommand, dispatch, listCommands, getActiveCommand;   // bound to the singleton
  export function noteSnapshot(): void;         // the double-snapshot guard, called by canvasStore.snapshot()
  export function closestNames(name: string, candidates: Iterable<string>, n = 3): string[];
  ```
- Error codes produced by the bus: `UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `BAD_PARAMS`, `BAD_RESULT`, `COMMAND_EXISTS`, `BAD_COMMAND_NAME`; handler throws are normalized by `toKernelError` (`INTERNAL` when uncoded).

- [ ] **Step 1: Write the failing tests**

```ts
// tests/commandBus.test.ts
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createCommandBus, closestNames, noteSnapshot, commandBus } from "../src/kernel/commands/bus";
import { createCanvasStore } from "../src/state/canvasStore";
import type { CommandSpec } from "../src/kernel/protocol/commands";

const spec = (name: string, extra: Partial<CommandSpec<unknown, unknown>> = {}): CommandSpec<unknown, unknown> => ({
  name,
  title: name,
  description: `test command ${name}`,
  params: z.object({}).describe("no params"),
  undo: "none",
  agentVisible: true,
  ...extra,
});

describe("command bus — registry", () => {
  it("rejects a bad name and a duplicate registration", () => {
    const bus = createCommandBus();
    expect(() => bus.registerCommand(spec("badname"), () => undefined)).toThrow(/namespace\.verbObject/);
    bus.registerCommand(spec("a.one"), () => undefined);
    expect(() => bus.registerCommand(spec("a.one"), () => undefined)).toThrowError(expect.objectContaining({ code: "COMMAND_EXISTS" }));
  });

  it("unregister removes the command", async () => {
    const bus = createCommandBus();
    const off = bus.registerCommand(spec("a.one"), () => 1);
    expect((await bus.dispatch("a.one")).ok).toBe(true);
    off();
    expect((await bus.dispatch("a.one")).ok).toBe(false);
  });

  it("lists descriptors and filters by availability / agentVisible / namespace", () => {
    const bus = createCommandBus({ availability: () => ({ canvasOpen: false, projectOpen: true }) });
    bus.registerCommand(spec("canvas.undo", { availableWhen: "canvasOpen" }), () => undefined);
    bus.registerCommand(spec("workspace.list", { availableWhen: "projectOpen", agentVisible: false }), () => undefined);
    bus.registerCommand(spec("system.status"), () => undefined);
    expect(bus.listCommands().map((d) => d.name).sort()).toEqual(["canvas.undo", "system.status", "workspace.list"]);
    expect(bus.listCommands({ available: true }).map((d) => d.name).sort()).toEqual(["system.status", "workspace.list"]);
    expect(bus.listCommands({ agentVisible: true }).map((d) => d.name).sort()).toEqual(["canvas.undo", "system.status"]);
    expect(bus.listCommands({ namespace: "canvas" }).map((d) => d.name)).toEqual(["canvas.undo"]);
    expect(bus.listCommands()[0]).toHaveProperty("paramsSchema");
  });
});

describe("command bus — dispatch pipeline", () => {
  it("unknown command → UNKNOWN_COMMAND naming the 3 closest matches", async () => {
    const bus = createCommandBus();
    for (const n of ["canvas.undo", "canvas.redo", "canvas.unite", "gen.run"]) bus.registerCommand(spec(n), () => undefined);
    const r = await bus.dispatch("canvas.und");
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("UNKNOWN_COMMAND");
    expect(r.error.detail).toContain("canvas.undo");
    expect(r.error.detail).toContain("canvas.redo");
    expect(r.error.detail).toContain("canvas.unite");
    expect(r.error.detail).not.toContain("gen.run");
  });

  it("availableWhen gates on the injected probes — including canvasOpen after a project switch", async () => {
    const probe = { canvasOpen: true, projectOpen: true };
    const bus = createCommandBus({ availability: () => ({ ...probe }) });
    const handler = vi.fn();
    bus.registerCommand(spec("canvas.undo", { availableWhen: "canvasOpen" }), handler);
    bus.registerCommand(spec("project.enter", { availableWhen: "always" }), handler);
    expect((await bus.dispatch("canvas.undo")).ok).toBe(true);
    // the gate window: project closed, store id still set (C3) — projectOpen false must win
    probe.projectOpen = false;
    const r = await bus.dispatch("canvas.undo");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NOT_AVAILABLE");
    expect((await bus.dispatch("project.enter")).ok).toBe(true);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("BAD_PARAMS carries the flattened zod issues; params default to {}", async () => {
    const bus = createCommandBus();
    bus.registerCommand(
      spec("gen.run", { params: z.object({ genId: z.string().describe("generator id") }) }),
      (p) => (p as { genId: string }).genId,
    );
    const bad = await bus.dispatch("gen.run", { genId: 5 });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.error.code).toBe("BAD_PARAMS");
      expect(bad.error.detail).toMatch(/genId/);
    }
    const ok = await bus.dispatch("gen.run", { genId: "g1" });
    expect(ok).toMatchObject({ ok: true, value: "g1" });
    const none = await bus.dispatch("gen.run");
    expect(none.ok).toBe(false); // {} is missing genId
  });

  it("boundary snapshot + undo round-trip through a real canvas store", async () => {
    const store = createCanvasStore();
    const bus = createCommandBus({ snapshot: () => store.getState().snapshot() });
    bus.registerCommand(spec("test.addNote", { undo: "boundary" }), () => {
      store.getState().mutate((d) => ({ nodes: [...d.nodes, { id: "t1", type: "text", position: { x: 0, y: 0 }, data: { text: "" } }], edges: d.edges }), { snapshot: false });
    });
    expect((await bus.dispatch("test.addNote")).ok).toBe(true);
    expect(store.getState().nodes).toHaveLength(1);
    expect(store.getState().past).toHaveLength(1);
    store.getState().undo();
    expect(store.getState().nodes).toHaveLength(0);
  });

  it("the double-snapshot guard warns only inside a boundary command's synchronous window", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // the app singleton is what canvasStore.snapshot() consults
    const offB = commandBus.registerCommand(spec("test.boundary", { undo: "boundary" }), () => noteSnapshot());
    const offI = commandBus.registerCommand(spec("test.internal", { undo: "internal" }), () => noteSnapshot());
    await commandBus.dispatch("test.internal");
    expect(warn).not.toHaveBeenCalled();
    await commandBus.dispatch("test.boundary");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("test.boundary");
    noteSnapshot(); // outside any command: silent (the settle-time rearrange case, I5)
    expect(warn).toHaveBeenCalledTimes(1);
    expect(commandBus.getActiveCommand()).toBeNull();
    offB();
    offI();
    warn.mockRestore();
  });

  it("handler throws become ok:false values with the thrown code, and the action log records both outcomes", async () => {
    const bus = createCommandBus();
    bus.registerCommand(spec("a.fails"), () => {
      throw Object.assign(new Error("clip bytes missing"), { code: "NOT_FOUND" });
    });
    bus.registerCommand(spec("a.plain"), () => {
      throw new Error("boom");
    });
    bus.registerCommand(spec("a.works"), async () => "v");
    const f = await bus.dispatch("a.fails");
    expect(f.ok).toBe(false);
    if (!f.ok) expect(f.error).toMatchObject({ code: "NOT_FOUND", message: "clip bytes missing" });
    const p = await bus.dispatch("a.plain");
    if (!p.ok) expect(p.error.code).toBe("INTERNAL");
    const w = await bus.dispatch("a.works", {}, { source: "keyboard" });
    expect(w).toMatchObject({ ok: true, value: "v" });
    const names = bus.actionLog.entries().map((e) => [e.name, e.ok, e.source]);
    expect(names).toEqual([["a.fails", false, "ui"], ["a.plain", false, "ui"], ["a.works", true, "keyboard"]]);
    expect(bus.actionLog.entries()[0].error?.code).toBe("NOT_FOUND");
    expect(typeof bus.actionLog.latest()?.durationMs).toBe("number");
  });

  it("emits command.dispatched / completed / failed with ctx stamps, and child dispatches carry the parent id", async () => {
    const events: { name: string; payload: unknown; ctx?: unknown }[] = [];
    const bus = createCommandBus({
      emit: (name, payload, ctx) => events.push({ name, payload, ctx }),
      context: () => ({ canvasId: "c1" }),
    });
    bus.registerCommand(spec("a.child"), (_p, ctx) => ctx.ctx.commandId);
    bus.registerCommand(spec("a.parent"), async (_p, ctx) => {
      const r = await ctx.dispatch("a.child");
      return r.ok ? r.value : null;
    });
    const r = await bus.dispatch("a.parent", {}, { source: "agent" });
    const parentId = bus.actionLog.entries().find((e) => e.name === "a.parent")!.id;
    expect(r).toMatchObject({ ok: true, value: parentId }); // the child saw its parent's id in ctx.commandId
    expect(events.map((e) => e.name)).toEqual([
      "command.dispatched", "command.dispatched", "command.completed", "command.completed",
    ]);
    expect(events[0].ctx).toMatchObject({ canvasId: "c1", commandId: parentId });
    const failing = createCommandBus({ emit: (name) => events.push({ name, payload: null }) });
    await failing.dispatch("nope.nope");
    expect(events[events.length - 1].name).toBe("command.failed");
  });

  it("validates a declared result schema (BAD_RESULT)", async () => {
    const bus = createCommandBus();
    bus.registerCommand(spec("q.bad", { result: z.object({ n: z.number() }) }), () => ({ n: "x" }));
    const r = await bus.dispatch("q.bad");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BAD_RESULT");
  });

  it("dispatch never throws: a synchronous handler exception is a value too", async () => {
    const bus = createCommandBus();
    bus.registerCommand(spec("a.sync"), () => {
      throw new Error("sync");
    });
    await expect(bus.dispatch("a.sync")).resolves.toMatchObject({ ok: false });
  });
});

describe("closestNames", () => {
  it("ranks by edit distance", () => {
    expect(closestNames("canvas.und", ["gen.run", "canvas.undo", "canvas.redo", "view.set"], 2)).toEqual(["canvas.undo", "canvas.redo"]);
  });
});
```

- [ ] **Step 2: Run to see it fail**

Run: `npx vitest run tests/commandBus.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the bus**

```ts
// src/kernel/commands/bus.ts
/**
 * The command bus — the only door into the app once Phase 2 lands.
 *
 *   dispatch(name, params, opts)
 *     → lookup (unknown → UNKNOWN_COMMAND naming the 3 closest names)
 *     → availableWhen guard (probes are INJECTED: the kernel never reads a store)
 *     → zod parse (BAD_PARAMS with the flattened issues)
 *     → undo:"boundary" ⇒ hooks.snapshot()
 *     → handler(params, ctx)  — active-command flag set for its synchronous window
 *     → optional result parse (BAD_RESULT)
 *     → command.completed / command.failed event (stubbed to the terminal until Phase 3)
 *     → action log (ring 200)
 *
 * Failures are VALUES (CommandResult ok:false), never throws across the bus.
 * DOM-free, store-free: runs unchanged in Node (vitest) and in the webview.
 */
import { z } from "zod";
import {
  assertCommandName,
  describeCommand,
  type CommandDescriptor,
  type CommandResult,
  type CommandSource,
  type CommandSpec,
  type UndoMode,
} from "../protocol/commands";
import { KernelError, toKernelError } from "../protocol/errors";
import type { EventCtx, EventName } from "../protocol/events";
import { ID_PREFIXES, newId } from "../protocol/ids";
import { createActionLog, type ActionLog } from "./actionLog";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface BusHooks {
  availability(): { canvasOpen: boolean; projectOpen: boolean };
  snapshot(): void;
  emit(name: EventName, payload: unknown, ctx?: EventCtx): void;
  log(level: LogLevel, tag: string, text: string, detail?: string): void;
  context(): EventCtx;
}

export interface CommandCtx {
  commandId: string;
  source: CommandSource;
  pluginId?: string;
  ctx: EventCtx;
  dispatch(name: string, params?: unknown): Promise<CommandResult>;
  emit(name: EventName, payload: unknown): void;
  log(level: LogLevel, text: string, detail?: string): void;
}

export type CommandHandler<P, R> = (params: P, ctx: CommandCtx) => R | Promise<R>;

export interface DispatchOptions {
  source?: CommandSource;
  pluginId?: string;
  ctx?: EventCtx;
}

export interface ActiveCommand {
  id: string;
  name: string;
  undo: UndoMode;
}

export interface ListFilter {
  available?: boolean;
  agentVisible?: boolean;
  namespace?: string;
}

export interface CommandBus {
  registerCommand<P, R>(spec: CommandSpec<P, R>, handler: CommandHandler<P, R>): () => void;
  dispatch(name: string, params?: unknown, opts?: DispatchOptions): Promise<CommandResult>;
  listCommands(filter?: ListFilter): CommandDescriptor[];
  getSpec(name: string): CommandSpec<unknown, unknown> | undefined;
  isAvailable(name: string): boolean;
  getActiveCommand(): ActiveCommand | null;
  setHooks(partial: Partial<BusHooks>): void;
  readonly actionLog: ActionLog;
}

const DEFAULT_HOOKS: BusHooks = {
  availability: () => ({ canvasOpen: false, projectOpen: false }),
  snapshot: () => undefined,
  emit: () => undefined,
  log: () => undefined,
  context: () => ({}),
};

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Levenshtein distance — small strings, plain DP. */
function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let left = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const cur = Math.min(prev[j] + 1, left + 1, prev[j - 1] + cost);
      prev[j - 1] = left;
      left = cur;
    }
    prev[b.length] = left;
  }
  return prev[b.length];
}

export function closestNames(name: string, candidates: Iterable<string>, n = 3): string[] {
  return [...candidates]
    .map((c) => ({ c, d: editDistance(name.toLowerCase(), c.toLowerCase()) }))
    .sort((x, y) => x.d - y.d || x.c.localeCompare(y.c))
    .slice(0, n)
    .map((x) => x.c);
}

function compactCtx(ctx: EventCtx): EventCtx {
  const out: EventCtx = {};
  for (const [k, v] of Object.entries(ctx)) if (v !== undefined) (out as Record<string, string>)[k] = v as string;
  return out;
}

export function createCommandBus(initial?: Partial<BusHooks>): CommandBus {
  const hooks: BusHooks = { ...DEFAULT_HOOKS, ...initial };
  const registry = new Map<string, { spec: CommandSpec<unknown, unknown>; handler: CommandHandler<unknown, unknown> }>();
  const actionLog = createActionLog();
  let active: ActiveCommand | null = null;

  const isAvailable = (spec: CommandSpec<unknown, unknown>): boolean => {
    const when = spec.availableWhen ?? "always";
    if (when === "always") return true;
    const a = hooks.availability();
    return when === "canvasOpen" ? a.canvasOpen : a.projectOpen;
  };

  const bus: CommandBus = {
    actionLog,
    setHooks(partial) {
      Object.assign(hooks, partial);
    },
    registerCommand(spec, handler) {
      assertCommandName(spec.name);
      if (registry.has(spec.name)) {
        throw new KernelError("COMMAND_EXISTS", `A command named "${spec.name}" is already registered.`, "Command names are global; pick another verb or namespace.");
      }
      registry.set(spec.name, { spec: spec as CommandSpec<unknown, unknown>, handler: handler as CommandHandler<unknown, unknown> });
      return () => {
        const cur = registry.get(spec.name);
        if (cur && cur.handler === (handler as CommandHandler<unknown, unknown>)) registry.delete(spec.name);
      };
    },
    getSpec: (name) => registry.get(name)?.spec,
    isAvailable(name) {
      const e = registry.get(name);
      return !!e && isAvailable(e.spec);
    },
    getActiveCommand: () => active,
    listCommands(filter = {}) {
      const out: CommandDescriptor[] = [];
      for (const { spec } of registry.values()) {
        if (filter.available !== undefined && isAvailable(spec) !== filter.available) continue;
        if (filter.agentVisible !== undefined && spec.agentVisible !== filter.agentVisible) continue;
        if (filter.namespace !== undefined && spec.name.split(".")[0] !== filter.namespace) continue;
        out.push(describeCommand(spec));
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    },
    async dispatch(name, params = {}, opts = {}) {
      const id = newId(ID_PREFIXES.command);
      const t0 = now();
      const source: CommandSource = opts.source ?? "ui";
      const ctx = compactCtx({ ...hooks.context(), ...opts.ctx, commandId: id });
      const entry = registry.get(name);
      const spec = entry?.spec;

      const fail = (err: KernelError): CommandResult => {
        const durationMs = Math.round((now() - t0) * 100) / 100;
        const error = err.toJSON();
        hooks.emit("command.failed", { id, name, source, pluginId: opts.pluginId, error, durationMs }, ctx);
        actionLog.append({ id, name, source, pluginId: opts.pluginId, ts: Date.now(), durationMs, ok: false, error, undo: spec?.undo ?? "none", params, ctx });
        return { id, ok: false, error, durationMs };
      };

      if (!entry || !spec) {
        const near = closestNames(name, registry.keys(), 3);
        return fail(
          new KernelError(
            "UNKNOWN_COMMAND",
            `No command named "${name}".`,
            near.length ? `Did you mean: ${near.join(", ")}? (commands.list shows every registered command.)` : "Nothing is registered yet.",
          ),
        );
      }
      if (!isAvailable(spec)) {
        const need = spec.availableWhen === "canvasOpen" ? "an open canvas" : "an open project";
        return fail(new KernelError("NOT_AVAILABLE", `"${name}" needs ${need}.`, "Enter a project first (project.enter), then retry."));
      }
      const parsed = spec.params.safeParse(params);
      if (!parsed.success) {
        return fail(new KernelError("BAD_PARAMS", `Bad parameters for "${name}".`, z.prettifyError(parsed.error)));
      }

      hooks.emit("command.dispatched", { id, name, source, pluginId: opts.pluginId }, ctx);
      if (spec.undo === "boundary") hooks.snapshot();

      const cctx: CommandCtx = {
        commandId: id,
        source,
        pluginId: opts.pluginId,
        ctx,
        dispatch: (childName, childParams) => bus.dispatch(childName, childParams, { source, pluginId: opts.pluginId, ctx }),
        emit: (evName, payload) => hooks.emit(evName, payload, ctx),
        log: (level, text, detail) => hooks.log(level, name, text, detail),
      };

      let value: unknown;
      const prev = active;
      active = { id, name, undo: spec.undo };
      try {
        let pending: unknown;
        try {
          pending = entry.handler(parsed.data, cctx); // synchronous window — the guard is live here
        } finally {
          active = prev;
        }
        value = await pending;
      } catch (err) {
        return fail(toKernelError(err));
      }
      if (spec.result) {
        const r = spec.result.safeParse(value);
        if (!r.success) return fail(new KernelError("BAD_RESULT", `"${name}" returned a value that does not match its result schema.`, z.prettifyError(r.error)));
      }
      const durationMs = Math.round((now() - t0) * 100) / 100;
      hooks.emit("command.completed", { id, name, source, pluginId: opts.pluginId, durationMs }, ctx);
      actionLog.append({ id, name, source, pluginId: opts.pluginId, ts: Date.now(), durationMs, ok: true, undo: spec.undo, params: parsed.data, ctx });
      return value === undefined ? { id, ok: true, durationMs } : { id, ok: true, value, durationMs };
    },
  };
  return bus;
}

/** The app singleton. Tests build their own with createCommandBus(). */
export const commandBus: CommandBus = createCommandBus();
export const registerCommand: CommandBus["registerCommand"] = (spec, handler) => commandBus.registerCommand(spec, handler);
export const dispatch: CommandBus["dispatch"] = (name, params, opts) => commandBus.dispatch(name, params, opts);
export const listCommands: CommandBus["listCommands"] = (filter) => commandBus.listCommands(filter);
export const getActiveCommand: CommandBus["getActiveCommand"] = () => commandBus.getActiveCommand();

let lastWarnedId: string | null = null;
/**
 * The double-snapshot guard (I5). canvasStore.snapshot() calls this. It warns
 * when a snapshot is taken inside the SYNCHRONOUS window of a command that
 * declared undo:"boundary" (the bus already snapshotted for it). Snapshots
 * outside any command (drag start, settle-time rearrange) are silent.
 */
export function noteSnapshot(): void {
  const a = commandBus.getActiveCommand();
  if (!a || a.undo !== "boundary" || a.id === lastWarnedId) return;
  lastWarnedId = a.id;
  console.warn(`[bus] "${a.name}" is registered undo:"boundary" but its handler took its own snapshot — register it undo:"internal" (one user action = one snapshot, I5).`);
}
```

```ts
// src/kernel/commands/index.ts
export * from "./actionLog";
export * from "./bus";
```

Edit `tests/kernelImports.test.ts:15-17` — add `"commands"` to the `SLICES` set (after `"shortcuts"`).

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run tests/commandBus.test.ts tests/kernelImports.test.ts`
Expected: all green (the kernel folder test now also sees `src/kernel/commands/*.ts` and finds no forbidden import — `zod`, `../protocol/*`, `./actionLog` only).

- [ ] **Step 5: Commit**

```bash
git add src/kernel/commands tests/commandBus.test.ts tests/kernelImports.test.ts
git commit -m "phase-2: command bus (registry, dispatch pipeline, injected probes, action log, double-snapshot guard) — failures are values"
```

---

### Task 3: Store hooks the bus needs (`defaultGenData`, `reset`, guard; `clearRf`; leave resets)

**Files:**
- Modify: `src/state/canvasStore.ts` (exports + `snapshot` + `addGenNode`)
- Modify: `src/canvas/rfInstance.ts`, `src/canvas/FlowCanvas.tsx` (onInit effect), `src/state/controller.ts:141-144`
- Test: `tests/history.test.ts` (add two cases)

**Interfaces:**
- Produces: `defaultGenData(kind: GenKind): GenNodeData` (exported from canvasStore); `CanvasState.reset(): void`; `clearRf(): void`.

- [ ] **Step 1: Add the failing tests to `tests/history.test.ts`**

```ts
import { defaultGenData } from "../src/state/canvasStore";

describe("canvas store — Phase 2 hooks", () => {
  it("defaultGenData is exactly what addGenNode writes", () => {
    const store = createCanvasStore();
    const s = () => store.getState();
    const img = s().addGenNode("imageGen", { x: 0, y: 0 });
    const vid = s().addGenNode("videoGen", { x: 500, y: 0 });
    expect(s().nodes.find((n) => n.id === img)!.data).toEqual(defaultGenData("imageGen"));
    expect(s().nodes.find((n) => n.id === vid)!.data).toEqual(defaultGenData("videoGen"));
    expect(defaultGenData("videoGen")).toEqual({ prompt: "", videoModel: "omni-flash", mode: "frames", durationSec: 8, batch: 1 });
  });

  it("reset() empties the store and clears the id so autosave's s.id gate closes (C3)", () => {
    const store = createCanvasStore();
    const s = () => store.getState();
    s().loadDoc({ schemaVersion: 3, id: "c1", name: "one", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });
    s().addGenNode("imageGen", { x: 0, y: 0 });
    expect(s().id).toBe("c1");
    s().reset();
    expect(s()).toMatchObject({ id: null, nodes: [], edges: [], past: [], future: [], rev: 0, name: "Canvas 1" });
  });
});
```

- [ ] **Step 2: Run — FAIL** (`defaultGenData` / `reset` missing).

- [ ] **Step 3: Implement**

`src/state/canvasStore.ts`:
- add the import `import { noteSnapshot } from "../kernel/commands/bus";` and `type GenNodeData` to the types import;
- add before `createCanvasStore`:
  ```ts
  /** The settings every generator carries from birth — the ONE definition
   *  (addGenNode and spawnGens write it; canvasBuilder writes its own stamped variant). */
  export function defaultGenData(kind: GenKind): GenNodeData {
    return kind === "imageGen"
      ? { prompt: "", model: "nano-banana-2", aspect: "9:16", batch: 1 }
      : { prompt: "", videoModel: "omni-flash", mode: "frames", durationSec: 8, batch: 1 };
  }
  ```
- `addGenNode`: replace the inline `data:` object with `data: defaultGenData(kind),` (keep the comment);
- `snapshot`: becomes
  ```ts
  snapshot: () => {
    noteSnapshot(); // Phase 2 double-snapshot guard (dev warning only)
    set((s) => ({ past: [...s.past.slice(-(HISTORY_LIMIT - 1)), snap(s.nodes, s.edges)], future: [] }));
  },
  ```
- add to `CanvasState` after `serialize`: `/** Back to the pristine store (project left): id null closes the autosave gate. */ reset: () => void;` and the implementation
  ```ts
  reset: () => set({ id: null, name: "Canvas 1", projectId: undefined, nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, past: [], future: [], rev: 0 }),
  ```

`src/canvas/rfInstance.ts`: add `export function clearRf(): void { instance = null; }` (FlowCanvas unmounts at the gate; a stale instance must not answer `screenToFlowPosition`).

`src/canvas/FlowCanvas.tsx`: next to the OS-drop effect add
```ts
// the gate unmounts this component: forget the React Flow instance (C3)
useEffect(() => () => clearRf(), []);
```
(import `clearRf` with `setRf`).

`src/state/controller.ts` `leaveProject`:
```ts
export async function leaveProject(): Promise<void> {
  await saveNow();
  canvasStore.getState().reset(); // the gate must not sit over a live, autosaving canvas (C3)
  useProjects.getState().closeProject();
}
```

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run tests/history.test.ts tests/genFeature.test.ts tests/batchOps.test.ts tests/videoGen.test.ts tests/flowEngine.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/state/canvasStore.ts src/canvas/rfInstance.ts src/canvas/FlowCanvas.tsx src/state/controller.ts tests/history.test.ts
git commit -m "phase-2: defaultGenData, store reset on project leave, clearRf, snapshot guard hook (C3 gate window; one snapshot per action)"
```

---

### Task 4: spawnGens fix + edge-slot migration (SCHEMA_VERSION 4)

**Files:**
- Modify: `src/canvas/spawnGens.ts` (whole file), `src/storage/migrations.ts:56-66`, `src/types.ts:7-10`
- Test: `tests/spawnGens.test.ts` (new), `tests/migrations.test.ts` (extend)

- [ ] **Step 1: Failing tests**

```ts
// tests/spawnGens.test.ts
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { canvasStore, defaultGenData } from "../src/state/canvasStore";
import { spawnFrameGens, spawnIngredientGens } from "../src/canvas/spawnGens";
import { refNodesOf, slotEdgeOf } from "../src/gen/genFeature";
import type { FlowEdgeData } from "../src/types";

function imageDoc() {
  return {
    schemaVersion: 4 as const, id: "c-spawn", name: "t", viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0, edges: [],
    nodes: [
      { id: "img1", type: "asset", position: { x: 0, y: 0 }, width: 200, data: { kind: "image", status: "ready", name: "a.png", path: "/a.png" } },
      { id: "img2", type: "asset", position: { x: 0, y: 400 }, width: 200, data: { kind: "image", status: "ready", name: "b.png", path: "/b.png" } },
    ],
  };
}
beforeEach(() => canvasStore.getState().loadDoc(imageDoc()));

describe("spawnGens writes the generator data addGenNode writes and real edgeRules edges", () => {
  it("frame spawn: one videoGen per image in frames mode, edge slot 'first' that slotEdgeOf finds", () => {
    spawnFrameGens(["img1", "img2"], "first");
    const gens = canvasStore.getState().nodes.filter((n) => n.type === "videoGen");
    expect(gens).toHaveLength(2);
    for (const g of gens) {
      expect(g.data).toEqual(defaultGenData("videoGen"));
      expect(g.id.startsWith("videoGen_")).toBe(true);
      const e = slotEdgeOf(g.id, "first");
      expect(e).toBeDefined();
      expect(e).toMatchObject({ sourceHandle: "out", targetHandle: "frameFirst", type: "flow" });
      expect(e!.data as FlowEdgeData).toEqual({ kind: "ref", slot: "first", deletable: true, tone: "normal" });
    }
    expect(canvasStore.getState().past).toHaveLength(1); // one undo step
  });

  it("ingredient spawn (one gen for all): videoGen is born in ingredients mode and refNodesOf sees every image", () => {
    spawnIngredientGens(["img1", "img2"], "videoGen", "one");
    const [g] = canvasStore.getState().nodes.filter((n) => n.type === "videoGen");
    expect(g.data).toEqual({ ...defaultGenData("videoGen"), mode: "ingredients" });
    expect(refNodesOf(g.id).map((n) => n.id).sort()).toEqual(["img1", "img2"]);
    expect((g.data as Record<string, unknown>).ingredients).toBeUndefined();
  });

  it("ingredient spawn (each) for image gens writes the image defaults", () => {
    spawnIngredientGens(["img1", "img2"], "imageGen", "each");
    const gens = canvasStore.getState().nodes.filter((n) => n.type === "imageGen");
    expect(gens).toHaveLength(2);
    for (const g of gens) expect(g.data).toEqual(defaultGenData("imageGen"));
  });
});
```

Append to `tests/migrations.test.ts`:
```ts
describe("migrations: v4 edge-slot normalization", () => {
  it("SCHEMA_VERSION is 4", () => expect(SCHEMA_VERSION).toBe(4));
  it("rewrites the handle-id slots spawnGens used to write and drops slot 'ref'", () => {
    const doc = { ...base(3), edges: [
      { id: "e1", source: "a", target: "g", targetHandle: "frameFirst", type: "flow", data: { kind: "ref", slot: "frameFirst" } },
      { id: "e2", source: "b", target: "g", targetHandle: "frameLast", type: "flow", data: { kind: "ref", slot: "frameLast" } },
      { id: "e3", source: "c", target: "g", targetHandle: "ref", type: "flow", data: { kind: "ref", slot: "ref" } },
      { id: "e4", source: "d", target: "g", targetHandle: "frameFirst", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } },
    ] } as unknown as CanvasDoc;
    const out = migrateDoc(doc);
    expect(out.schemaVersion).toBe(4);
    const slot = (id: string) => (out.edges.find((e) => e.id === id)!.data as { slot?: unknown }).slot;
    expect(slot("e1")).toBe("first");
    expect(slot("e2")).toBe("last");
    expect("slot" in (out.edges.find((e) => e.id === "e3")!.data as object)).toBe(false);
    expect(slot("e4")).toBe("first");
    expect(out.edges.find((e) => e.id === "e1")!.data).toMatchObject({ deletable: true, tone: "normal" });
  });
});
```
(Update the existing `"SCHEMA_VERSION is 3"` assertion to 4 and the describe title to "(v4)"; the v2-cancelled test's `expect(out.schemaVersion).toBe(3)` becomes `toBe(SCHEMA_VERSION)`.)

- [ ] **Step 2: Run — FAIL** (`spawnGens` still writes the old shapes; version 3).

- [ ] **Step 3: Implement**

`src/canvas/spawnGens.ts` — full replacement:
```ts
/**
 * Spawn generators FROM selected image nodes. Frames mode: one video gen
 * PER image (that image wired as first/last frame). Ingredients: either one
 * gen fed by ALL images, or one gen per image.
 *
 * Phase 2: writes exactly the data addGenNode writes (defaultGenData) and
 * real edgeRules edges — the old local refEdge stored HANDLE ids in
 * data.slot, which slotEdgeOf/refNodesOf never matched (07 §5.5).
 */
import type { Node } from "@xyflow/react";
import { canvasStore, defaultGenData } from "../state/canvasStore";
import { useApp } from "../state/appStore";
import { newId } from "../utils/ids";
import { refEdge } from "./edgeRules";

const wOf = (n: Node) => (n.measured?.width as number | undefined) ?? (typeof n.width === "number" ? n.width : 200);

export function spawnFrameGens(imageIds: string[], slot: "first" | "last"): void {
  const store = canvasStore.getState();
  const imgs = store.nodes.filter((n) => imageIds.includes(n.id));
  if (imgs.length === 0) return;
  store.snapshot();
  store.mutate(
    (d) => {
      const nodes = [...d.nodes];
      const edges = [...d.edges];
      for (const img of imgs) {
        const genId = newId("videoGen");
        nodes.push({ id: genId, type: "videoGen", position: { x: img.position.x + wOf(img) + 70, y: img.position.y }, data: defaultGenData("videoGen"), width: 380 });
        edges.push(refEdge(img.id, genId, slot));
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  useApp.getState().toast(`${imgs.length} video generator(s) created (${slot} frame)`);
}

export function spawnIngredientGens(imageIds: string[], kind: "videoGen" | "imageGen", per: "one" | "each"): void {
  const store = canvasStore.getState();
  const imgs = store.nodes.filter((n) => imageIds.includes(n.id));
  if (imgs.length === 0) return;
  store.snapshot();
  store.mutate(
    (d) => {
      const nodes = [...d.nodes];
      const edges = [...d.edges];
      const groups = per === "one" ? [imgs] : imgs.map((i) => [i]);
      for (const group of groups) {
        const right = Math.max(...group.map((g) => g.position.x + wOf(g)));
        const top = Math.min(...group.map((g) => g.position.y));
        const genId = newId(kind);
        // an ingredient spawn is born in ingredients mode (decision D2): its edges target the "ref" handle
        const data = kind === "videoGen" ? { ...defaultGenData("videoGen"), mode: "ingredients" as const } : defaultGenData("imageGen");
        nodes.push({ id: genId, type: kind, position: { x: right + 70, y: top }, data, width: 380 });
        for (const g of group) edges.push(refEdge(g.id, genId));
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  useApp.getState().toast("Generator(s) created with ingredients");
}
```

`src/types.ts:7-10`: `SCHEMA_VERSION = 4` and extend the history comment: `· 4 = edge data.slot normalized (frameFirst→first, frameLast→last, ref→none; Phase 2)`.

`src/storage/migrations.ts`: header history gets `· 4 = edge data.slot normalization (Phase 2 — spawnGens used to store handle ids)`; the `edges:` map becomes
```ts
edges: out.edges.map((e) => {
  const raw = (e.data ?? {}) as Record<string, unknown>;
  // v4: spawnGens (pre-Phase-2) stored the HANDLE id in data.slot; the
  // typed value is "first" | "last" | absent.
  const { slot: slotRaw, ...rest } = raw;
  const slot = slotRaw === "frameFirst" ? "first" : slotRaw === "frameLast" ? "last" : slotRaw === "ref" ? undefined : slotRaw;
  return {
    ...e,
    type: e.type ?? "flow",
    // videoGen's old single "in" handle became the "ref" (ingredients)
    // input — but generator→result edges keep their "in".
    targetHandle: e.targetHandle === "in" && raw.kind !== "result" ? "ref" : e.targetHandle,
    data: { kind: "link", deletable: true, tone: "normal", ...rest, ...(slot === undefined ? {} : { slot }) },
  };
}),
```

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run tests/spawnGens.test.ts tests/migrations.test.ts tests/genFeature.test.ts tests/videoGen.test.ts`

- [ ] **Step 5: Commit**

```bash
git add src/canvas/spawnGens.ts src/storage/migrations.ts src/types.ts tests/spawnGens.test.ts tests/migrations.test.ts
git commit -m "phase-2: spawnGens writes defaultGenData + edgeRules.refEdge; SCHEMA_VERSION 4 normalizes edge slots (frame chips and piles now see spawned edges)"
```

---

### Task 5: Pure extractions the commands need (library/canvasIn, prompts/applyPrompt, canvasBuilder report, project-scoped deleteCanvas)

**Files:**
- Create: `src/library/canvasIn.ts`, `src/prompts/applyPrompt.ts`, `tests/controller.test.ts`
- Modify: `src/canvas/ToolsRail.tsx:18-60` (import from canvasIn; delete the private copies), `src/library/LibraryView.tsx:655-696` (call `placeScreenshotNode`), `src/docs/canvasBuilder.ts:229-280`, `src/state/controller.ts:194-230`

**Interfaces:**
- Produces:
  ```ts
  // src/library/canvasIn.ts
  export function specOfItem(item: LibraryItem): FrameSpec;                       // verbatim ToolsRail.specOf
  export function addItemToCanvas(item: LibraryItem): string;                    // verbatim ToolsRail.addItemToCanvas, returns the new node id
  export interface ScreenshotPlacement { itemId: string; sourceItemId: string; name: string; width: number; height: number }
  export function placeScreenshotNode(p: ScreenshotPlacement): string | null;   // verbatim LibraryView node-insert (:653-696) with newId("asset") — C18; null when the source video is not on the open canvas
  // src/prompts/applyPrompt.ts
  export function applyPromptToGenerator(genId: string, text: string): void;    // canvasStore.commitPrompt(genId, text)  (D3)
  // src/docs/canvasBuilder.ts
  export interface BuiltCanvas { id: string; name: string; live: boolean; added: number; updated: number; removed: number }
  export interface BuildReport { summary: string; canvases: BuiltCanvas[] }
  export async function buildDocCanvasesReport(doc: DocEntry): Promise<BuildReport>;
  export async function buildDocCanvases(doc: DocEntry): Promise<string>;      // unchanged signature = report.summary
  ```

- [ ] **Step 1: Failing test for D1 (`tests/controller.test.ts`)**

```ts
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { useProjects } from "../src/projects/projectsStore";
import { useApp } from "../src/state/appStore";
import { canvasStore } from "../src/state/canvasStore";
import { getStorage } from "../src/storage/storage";
import { deleteActiveCanvas } from "../src/state/controller";
import { SCHEMA_VERSION, type CanvasDoc } from "../src/types";

const doc = (id: string, projectId: string, nodes: CanvasDoc["nodes"] = []): CanvasDoc =>
  ({ schemaVersion: SCHEMA_VERSION, id, name: id, projectId, viewport: { x: 0, y: 0, zoom: 1 }, nodes, edges: [], updatedAt: 1 });

describe("deleteActiveCanvas chooses neighbours inside the active project (D1)", () => {
  beforeEach(() => canvasStore.getState().reset());

  it("safe-delete merges into the project's own left neighbour, never into another project's canvas", async () => {
    const p = useProjects.getState();
    const a = (await p.createProject("A", "Ai UGC"))!;
    const b = (await p.createProject("B", "Ai UGC"))!;
    const storage = getStorage();
    await storage.saveCanvas(doc("cB1", b));
    await storage.saveCanvas(doc("cA1", a));
    await storage.saveCanvas(doc("cA2", a, [{ id: "n1", type: "text", position: { x: 10, y: 10 }, data: { text: "x" } }]));
    await storage.setIndex({ order: ["cB1", "cA1", "cA2"], activeId: "cA2" }); // global order: B's canvas sits to the LEFT of A's
    p.openProject(a);
    const metas = (await storage.listCanvases()).filter((m) => m.projectId === a);
    useApp.getState().setCanvases(metas, "cA2");
    canvasStore.getState().loadDoc((await storage.loadCanvas("cA2"))!);

    await deleteActiveCanvas("safe");

    expect((await storage.loadCanvas("cB1"))!.nodes).toHaveLength(0); // untouched
    expect((await storage.loadCanvas("cA1"))!.nodes.map((n) => n.id)).toEqual(["n1"]);
    expect(await storage.loadCanvas("cA2")).toBeUndefined();
    expect(canvasStore.getState().id).toBe("cA1");
  });

  it("purging the project's last canvas creates a fresh canvas STAMPED with the project, not a foreign one", async () => {
    const p = useProjects.getState();
    const a = (await p.createProject("A2", "Ai UGC"))!;
    const b = (await p.createProject("B2", "Ai UGC"))!;
    const storage = getStorage();
    await storage.saveCanvas(doc("dB1", b));
    await storage.saveCanvas(doc("dA1", a));
    await storage.setIndex({ order: ["dB1", "dA1"], activeId: "dA1" });
    p.openProject(a);
    useApp.getState().setCanvases((await storage.listCanvases()).filter((m) => m.projectId === a), "dA1");
    canvasStore.getState().loadDoc((await storage.loadCanvas("dA1"))!);

    await deleteActiveCanvas("purge");

    const open = canvasStore.getState();
    expect(open.id).not.toBe("dB1");
    expect(open.projectId).toBe(a);
    expect((await storage.loadCanvas(open.id!))?.projectId).toBe(a);
  });
});
```
(`loadCanvas` of a deleted id returns `undefined` per `StorageAdapter` — confirm against `src/storage/storage.ts:59-70` while implementing; if it returns `null`, assert `toBeFalsy()`.)

- [ ] **Step 2: Run — FAIL** (today cA2's node lands in cB1 / the new canvas has no projectId).

- [ ] **Step 3: Implement**

`src/state/controller.ts` `deleteActiveCanvas` (replace lines 194-230):
```ts
export async function deleteActiveCanvas(mode: "safe" | "purge" = "purge"): Promise<void> {
  const app = useApp.getState();
  const id = app.activeId;
  if (!id) return;
  const storage = getStorage();
  const index0 = await storage.getIndex();
  // Phase 2 (D1): the index is GLOBAL across projects — neighbours are chosen
  // among this project's canvases only, so nodes never merge into, and the
  // app never opens, another project's canvas.
  const mine = new Set(app.canvases.map((c) => c.id));
  const ordered = index0.order.filter((x) => mine.has(x));
  const pos = ordered.indexOf(id);
  const siblings = ordered.filter((x) => x !== id);
  const { useLibrary } = await import("../library/libraryStore");
  if (mode === "safe" && siblings.length > 0) {
    // move every node/edge onto the surviving canvas, offset clear of it
    const targetId = siblings[Math.max(0, pos - 1)] ?? siblings[0];
    const target = await storage.loadCanvas(targetId);
    const cur = canvasStore.getState();
    if (target && cur.nodes.length > 0) {
      const tRight = target.nodes.length ? Math.max(...target.nodes.map((n: { position: { x: number }; width?: unknown }) => n.position.x + (typeof n.width === "number" ? n.width : 300))) : 0;
      const mLeft = Math.min(...cur.nodes.map((n) => n.position.x));
      const dx = tRight + 140 - mLeft;
      target.nodes = [...target.nodes, ...cur.nodes.map((n) => ({ ...n, selected: false, position: { x: n.position.x + dx, y: n.position.y } }))];
      target.edges = [...target.edges, ...cur.edges];
      await storage.saveCanvas(target);
      useLibrary.getState().retargetCanvasRoot(id, targetId, target.name);
    }
  } else {
    useLibrary.getState().purgeCanvasRoot(id);
  }
  await storage.deleteCanvas(id);
  const index = await storage.getIndex();
  const order = index.order.filter((x) => x !== id);
  const remaining = order.filter((x) => mine.has(x));
  if (remaining.length === 0) {
    const doc = emptyDoc("Canvas 1", useProjects.getState().activeId ?? undefined);
    await storage.saveCanvas(doc);
    order.push(doc.id);
    remaining.push(doc.id);
  }
  const nextId = remaining[Math.max(0, pos - 1)] ?? remaining[0];
  await storage.setIndex({ order, activeId: nextId });
  await openCanvas(nextId);
}
```

`src/library/canvasIn.ts`:
```ts
/**
 * Library → canvas. The one place a Library item becomes a canvas node:
 * "Add to canvas" (an asset born ready that remembers its twin in
 * data.libraryItemId) and the editor's screenshot placement. Moved verbatim
 * from ToolsRail.tsx / LibraryView.tsx (:655-696) in Phase 2 so commands can call them.
 */
import { canvasStore, cascadeFrom } from "../state/canvasStore";
import { useLibrary } from "./libraryStore";
import { absolutePath } from "./libraryFs";
import type { LibraryItem } from "./types";
import type { FrameSpec } from "../canvas/frameAssign";
import { newId } from "../utils/ids";
import { getRf } from "../canvas/rfInstance";

export function specOfItem(item: LibraryItem): FrameSpec {
  /* body of ToolsRail.specOf, verbatim */
}

export function addItemToCanvas(item: LibraryItem): string {
  /* body of ToolsRail.addItemToCanvas, verbatim, except: const id = newId("asset") is hoisted and returned */
}

export interface ScreenshotPlacement { itemId: string; sourceItemId: string; name: string; width: number; height: number }

/** The node-insert half of takeScreenshot (LibraryView.tsx:653-696), verbatim
 *  except for the id (newId("asset") — C18). Returns the node id, or null when
 *  the source video is not on the open canvas. */
export function placeScreenshotNode(p: ScreenshotPlacement): string | null {
  const cs = canvasStore.getState();
  const srcNode = cs.nodes.find((n) => (n.data as { libraryItemId?: string }).libraryItemId === p.sourceItemId);
  if (!srcNode) return null;
  const w = srcNode.measured?.width ?? (typeof srcNode.width === "number" ? srcNode.width : 200);
  const ar = p.width / p.height;
  const nh = (srcNode.measured?.height as number | undefined) ?? (typeof srcNode.height === "number" ? srcNode.height : 300);
  const nw = Math.min(720, Math.max(110, Math.round(nh * ar)));
  /* … the band / next-free-x loop verbatim … */
  const id = newId("asset");
  cs.snapshot();
  cs.mutate((d) => ({ nodes: [...d.nodes, { id, type: "asset", position: { x, y: srcNode.position.y }, width: nw, height: nh, data: { kind: "image", status: "ready", name: p.name, path: "", blobKey: `libmedia:${p.itemId}`, width: p.width, height: p.height, libraryItemId: p.itemId } } as never], edges: d.edges }), { snapshot: false });
  return id;
}
```
(`absolutePath` — confirm its export name/location from `ToolsRail.tsx:1-17` imports while implementing; copy the same import.)

`src/canvas/ToolsRail.tsx`: delete `specOf`/`addItemToCanvas`, import `{ addItemToCanvas, specOfItem }` from `../library/canvasIn`, replace `specOf(item)` with `specOfItem(item)` (the three frame rows; they become dispatches in Task 7).

`src/library/LibraryView.tsx:655-696`: replace the whole `if (srcNode) { … }` block with
```ts
const placed = placeScreenshotNode({ itemId: id, sourceItemId: item.id, name, width: video.videoWidth, height: video.videoHeight });
```
and use `placed` instead of `srcNode` in the toast condition (`placed ? "Screenshot beside the video" : …`). (Task 7 turns this call into a dispatch of `library.screenshotToCanvas`.)

`src/prompts/applyPrompt.ts`:
```ts
/** Put a library prompt into a generator's prompt box — through commitPrompt, so one Ctrl+Z brings the typed prompt back (Phase 2, D3). */
import { canvasStore } from "../state/canvasStore";
export function applyPromptToGenerator(genId: string, text: string): void {
  canvasStore.getState().commitPrompt(genId, text);
}
```

`src/docs/canvasBuilder.ts`: `upsertCanvas` returns `{ id, live, added, updated, removed }` (live branch: `{ id: meta.id, live: true, ...r }`; storage branch: `{ id: target.id, live: false, ...r }`); add
```ts
export interface BuiltCanvas { id: string; name: string; live: boolean; added: number; updated: number; removed: number }
export interface BuildReport { summary: string; canvases: BuiltCanvas[] }

export async function buildDocCanvasesReport(doc: DocEntry): Promise<BuildReport> {
  const items = useLibrary.getState().items;
  const ugc = await upsertCanvas(doc, "UGC", (ex) => reconcileUgc(ex, ugcSpecs(doc)));
  const roots = useLibrary.getState().roots;
  const broll = await upsertCanvas(doc, "B-Rolls", (ex) => reconcileBroll(ex, brollSpecs(doc, items, roots)));
  await refreshTabs(); // without this the new canvases exist but stay invisible
  const summary = `UGC: +${ugc.added} ~${ugc.updated} −${ugc.removed} · B-Rolls: +${broll.added} ~${broll.updated} −${broll.removed}`;
  log("build", `"${doc.name}" → ${summary}`);
  return { summary, canvases: [{ name: `${doc.name} · UGC`, ...ugc }, { name: `${doc.name} · B-Rolls`, ...broll }] };
}

export async function buildDocCanvases(doc: DocEntry): Promise<string> {
  return (await buildDocCanvasesReport(doc)).summary;
}
```

- [ ] **Step 4: Run — PASS**

Run: `npm run check` (tsc must be green — ToolsRail/LibraryView imports; all tests).

- [ ] **Step 5: Commit**

```bash
git add src/library/canvasIn.ts src/prompts/applyPrompt.ts src/docs/canvasBuilder.ts src/state/controller.ts src/canvas/ToolsRail.tsx src/library/LibraryView.tsx tests/controller.test.ts
git commit -m "phase-2: extract library/canvasIn + prompts/applyPrompt, canvasBuilder report, project-scoped safe-delete (D1 — no cross-project merges)"
```

---

### Task 6: Register the core commands (`src/commands/`)

**Files:**
- Create: `src/commands/schemas.ts`, `src/commands/graphView.ts`, `src/commands/hooks.ts`, `src/commands/defs/canvas.ts`, `src/commands/defs/gen.ts`, `src/commands/defs/workspace.ts`, `src/commands/defs/project.ts`, `src/commands/defs/view.ts`, `src/commands/defs/bridges.ts`, `src/commands/defs/queries.ts`, `src/commands/registerCore.ts`
- Modify: `src/state/appStore.ts` (`paletteOpen`, `togglePalette`)
- Test: `tests/graphView.test.ts`, `tests/coreCommands.test.ts`

**Interfaces:**
- Produces: `registerCoreCommands(bus = commandBus)`; `installBusHooks(bus)`; `compactGraph(nodes, edges, meta)`; `CORE_COMMAND_NAMES` (derived, for docs tests).
- Every handler follows the same shape: resolve ids → `KernelError("NOT_FOUND", …)` when missing → call the doorway → return plain data or nothing.

- [ ] **Step 1: Failing tests**

```ts
// tests/graphView.test.ts
import { describe, expect, it } from "vitest";
import { compactGraph } from "../src/commands/graphView";
import { assertPayloadSerializable } from "../src/kernel/protocol/events";

describe("graph.get compact view", () => {
  it("whitelists data per node type, drops RF internals, keeps edges as ids + kind/slot", () => {
    const nodes = [
      { id: "a", type: "asset", position: { x: 1, y: 2 }, width: 170, measured: { width: 170, height: 236 }, dragging: false, selected: true, data: { kind: "image", status: "ready", name: "a.png", path: "C:/a.png", posterKey: "poster:a", secret: "no" } },
      { id: "g", type: "imageGen", position: { x: 0, y: 0 }, data: { prompt: "p", model: "nano-banana-2", aspect: "9:16", batch: 2, refsCollapsed: true } },
      { id: "r", type: "genImage", position: { x: 0, y: 0 }, data: { status: "ready", genId: "g", batchId: "b", prompt: "p", model: "nano-banana-2", aspect: "9:16", name: "n", picked: true, seq: 3, blobKey: "genimg:r" } },
      { id: "t", type: "text", position: { x: 0, y: 0 }, data: { text: "note" } },
    ];
    const edges = [{ id: "e", source: "a", target: "g", sourceHandle: "out", targetHandle: "ref", type: "flow", data: { kind: "ref", slot: "first", deletable: true, tone: "normal" } }];
    const g = compactGraph(nodes as never, edges as never, { canvasId: "c", name: "one", rev: 3 });
    expect(() => assertPayloadSerializable(g)).not.toThrow();
    expect(g.nodes[0]).toEqual({ id: "a", type: "asset", position: { x: 1, y: 2 }, width: 170, height: 236, selected: true, data: { kind: "image", status: "ready", name: "a.png" } });
    expect(g.nodes[1].data).toEqual({ prompt: "p", model: "nano-banana-2", aspect: "9:16", batch: 2, refsCollapsed: true });
    expect(g.nodes[2].data).toEqual({ status: "ready", genId: "g", batchId: "b", prompt: "p", model: "nano-banana-2", aspect: "9:16", name: "n", picked: true, seq: 3, blobKey: "genimg:r" });
    expect(g.nodes[3].data).toEqual({ text: "note" });
    expect(g.edges).toEqual([{ id: "e", source: "a", target: "g", kind: "ref", slot: "first" }]);
    expect(g).toMatchObject({ canvasId: "c", name: "one", rev: 3 });
  });
});
```

```ts
// tests/coreCommands.test.ts
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
import { canvasStore } from "../src/state/canvasStore";
import { useProjects } from "../src/projects/projectsStore";
import { COMMAND_NAME_RE, describeCommand } from "../src/kernel/protocol/commands";
import { assertPayloadSerializable } from "../src/kernel/protocol/events";
import { KEY_ACTIONS } from "../src/shortcuts/keymap";

const bus = createCommandBus();
registerCoreCommands(bus);
const doc = () => ({ schemaVersion: 4 as const, id: "c-cmd", name: "cmd", nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, updatedAt: 0 });

beforeEach(() => canvasStore.getState().loadDoc(doc()));

describe("core command registry", () => {
  it("registers every command the spec names, with valid names and describable schemas", () => {
    const names = bus.listCommands().map((d) => d.name);
    for (const n of [
      "canvas.ingestFiles", "canvas.importViaPicker", "canvas.addGenerator", "canvas.addTextNote", "canvas.deleteSelection", "canvas.deleteNodes",
      "canvas.duplicateSelection", "canvas.selectAll", "canvas.clearSelection", "canvas.undo", "canvas.redo", "canvas.connect", "canvas.deleteEdge",
      "canvas.copySelection", "canvas.pasteGraph", "canvas.setNodeParams", "canvas.commitPrompt", "canvas.renameNode", "canvas.appendPrompts",
      "gen.run", "gen.newGeneratorFrom", "gen.addReferenceUploads", "gen.setFrameUpload", "gen.assignFrame", "gen.assignFrameFromSpec",
      "gen.spawnFrameGenerators", "gen.spawnIngredientGenerators", "gen.rearrange", "gen.togglePick", "gen.toggleLike", "gen.expandStack",
      "gen.expandBatch", "gen.recollapseBatch", "gen.deleteUnpicked", "gen.expandRefs", "gen.collapseRefs",
      "workspace.createCanvas", "workspace.switchCanvas", "workspace.duplicateCanvas", "workspace.deleteCanvas", "workspace.renameCanvas",
      "workspace.jumpToCanvas", "workspace.cycleCanvas", "workspace.list",
      "project.enter", "project.create", "project.delete", "project.leave",
      "view.set", "tool.set", "view.fitAll", "view.zoomToSelection", "view.zoomIn", "view.zoomOut", "view.zoomTo",
      "help.toggleCheatsheet", "help.togglePalette", "terminal.toggle", "terminal.clear",
      "library.addItemToCanvas", "library.assignItemFrame", "library.screenshotToCanvas", "library.sendNodeToLibrary",
      "prompts.sendImageToCanvas", "prompts.pickForGenerator", "docs.buildCanvases",
      "graph.get", "system.status", "commands.list",
    ]) expect(names, `missing ${n}`).toContain(n);
    for (const n of names) expect(n).toMatch(COMMAND_NAME_RE);
    for (const n of names) expect(() => describeCommand(bus.getSpec(n)!)).not.toThrow();
  });

  it("every KEY_ACTIONS id in the canvas namespace is a registered command (D4)", () => {
    const names = new Set(bus.listCommands().map((d) => d.name));
    for (const a of KEY_ACTIONS) if (a.id.startsWith("canvas.")) expect(names.has(a.id), a.id).toBe(true);
  });

  it("queries are agentVisible and undo:none; picker commands are hidden from agents", () => {
    for (const q of ["graph.get", "workspace.list", "system.status", "commands.list"]) expect(bus.getSpec(q)).toMatchObject({ undo: "none", agentVisible: true });
    for (const p of ["canvas.importViaPicker", "gen.addReferenceUploads", "gen.setFrameUpload"]) expect(bus.getSpec(p)!.agentVisible).toBe(false);
    expect(bus.getSpec("canvas.undo")!.undo).toBe("none");
    expect(bus.getSpec("canvas.addGenerator")!.undo).toBe("internal");
  });
});

describe("core commands behave (live canvasStore, probes forced open)", () => {
  const open = createCommandBus({ availability: () => ({ canvasOpen: true, projectOpen: true }) });
  registerCoreCommands(open);

  it("canvas.addGenerator → canvas.commitPrompt → canvas.setNodeParams → canvas.undo round-trip", async () => {
    const r = await open.dispatch("canvas.addGenerator", { kind: "imageGen", pos: { x: 10, y: 10 } });
    expect(r.ok).toBe(true);
    const nodeId = (r as { value: { nodeId: string } }).value.nodeId;
    expect((await open.dispatch("canvas.commitPrompt", { nodeId, prompt: "hello" })).ok).toBe(true);
    expect((await open.dispatch("canvas.setNodeParams", { nodeIds: [nodeId], patch: { batch: 3 } })).ok).toBe(true);
    const n = () => canvasStore.getState().nodes.find((x) => x.id === nodeId)!.data as { prompt: string; batch: number };
    expect(n()).toMatchObject({ prompt: "hello", batch: 3 });
    await open.dispatch("canvas.undo"); // undoes the prompt commit (setNodeParams never snapshots — today's behaviour)
    expect(n().prompt).toBe("");
    const bad = await open.dispatch("canvas.setNodeParams", { nodeIds: [nodeId], patch: { status: "ready" } });
    expect(bad.ok).toBe(false); // whitelist: status is not user-settable
  });

  it("canvas.deleteNodes / canvas.deleteEdge / canvas.connect report NOT_FOUND and edge ids", async () => {
    const a = (await open.dispatch("canvas.addGenerator", { kind: "imageGen", pos: { x: 0, y: 0 } })) as { value: { nodeId: string } };
    const b = (await open.dispatch("canvas.addGenerator", { kind: "videoGen", pos: { x: 500, y: 0 } })) as { value: { nodeId: string } };
    const c = await open.dispatch("canvas.connect", { source: a.value.nodeId, target: b.value.nodeId, sourceHandle: "out", targetHandle: "in" });
    expect(c.ok).toBe(true);
    const edgeId = (c as { value: { edgeId: string } }).value.edgeId;
    expect(canvasStore.getState().edges.map((e) => e.id)).toEqual([edgeId]);
    expect((await open.dispatch("canvas.deleteEdge", { edgeId: "nope" })).ok).toBe(false);
    expect((await open.dispatch("canvas.deleteEdge", { edgeId })).ok).toBe(true);
    expect(canvasStore.getState().edges).toHaveLength(0);
    const d = await open.dispatch("canvas.deleteNodes", { nodeIds: [a.value.nodeId, "ghost"] });
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.error.code).toBe("NOT_FOUND");
    expect((await open.dispatch("canvas.deleteNodes", { nodeIds: [a.value.nodeId] })).ok).toBe(true);
    expect(canvasStore.getState().nodes.map((n) => n.id)).toEqual([b.value.nodeId]);
  });

  it("graph.get returns the compact, serializable view; commands.list only agent-visible ones", async () => {
    await open.dispatch("canvas.addTextNote", { pos: { x: 0, y: 0 } });
    const g = await open.dispatch("graph.get");
    expect(g.ok).toBe(true);
    const v = (g as { value: { nodes: unknown[]; canvasId: string } }).value;
    expect(v.canvasId).toBe("c-cmd");
    expect(v.nodes).toHaveLength(1);
    expect(() => assertPayloadSerializable(v)).not.toThrow();
    const l = (await open.dispatch("commands.list")) as { value: { name: string; agentVisible: boolean }[] };
    expect(l.value.every((d) => d.agentVisible)).toBe(true);
  });

  it("project.create refuses disabled categories with CATEGORY_DISABLED; project.enter refuses unknown ids", async () => {
    const r = await open.dispatch("project.create", { name: "x", category: "Podcast" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("CATEGORY_DISABLED");
    const e = await open.dispatch("project.enter", { projectId: "proj_nope" });
    expect(e.ok).toBe(false);
    if (!e.ok) expect(e.error.code).toBe("NOT_FOUND");
    expect(useProjects.getState().activeId).toBeNull();
  });

  it("workspace.deleteCanvas safe on a single-canvas project is refused (D1)", async () => {
    const r = await open.dispatch("workspace.deleteCanvas", { mode: "safe" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("SINGLE_CANVAS");
  });

  it("system.status reads engine mode and the test-mode flag without touching them", async () => {
    const s = (await open.dispatch("system.status")) as { ok: true; value: { engine: string; testMode: boolean; commands: number } };
    expect(s.ok).toBe(true);
    expect(["placeholder", "flow"]).toContain(s.value.engine);
    expect(s.value.testMode).toBe(true);
    expect(s.value.commands).toBeGreaterThan(40);
  });
});
```
(`"Podcast"` — use any entry of `PROJECT_CATEGORIES` other than `"Ai UGC"`; check `src/projects/types.ts:8-20` while implementing.)

- [ ] **Step 2: Run — FAIL** (modules missing).

- [ ] **Step 3: Implement**

`src/commands/schemas.ts`:
```ts
import { z } from "zod";
import { ASPECTS } from "../gen/models";

export const PointSchema = z.object({ x: z.number().describe("x"), y: z.number().describe("y") }).describe("a point in canvas (flow) coordinates");
export const NodeIdsSchema = z.array(z.string().describe("node id")).min(1).describe("one or more node ids");
export const DroppedFileSchema = z.object({
  path: z.string().describe("absolute path (desktop) or blob: URL (browser)"),
  name: z.string().describe("file name with extension"),
  ephemeral: z.boolean().describe("true when the path dies with the session (browser drops)"),
}).describe("a file as the platform layer reports it");
export const FrameSpecSchema = z.object({
  name: z.string().describe("display name"),
  path: z.string().optional().describe("absolute path when the image is a file"),
  blobKey: z.string().optional().describe("blob-store key when the bytes live in IndexedDB"),
  posterKey: z.string().optional().describe("thumbnail key"),
  width: z.number().optional().describe("pixel width"),
  height: z.number().optional().describe("pixel height"),
}).describe("an image that may not be on the canvas yet");
export const GenParamsPatchSchema = z.object({
  model: z.enum(["nano-banana-2", "nano-banana-pro"]).optional().describe("image model"),
  aspect: z.enum(ASPECTS as [string, ...string[]]).optional().describe("aspect ratio"),
  batch: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional().describe("results per run"),
  videoModel: z.enum(["veo-3-1", "omni-flash"]).optional().describe("video model"),
  mode: z.enum(["frames", "ingredients"]).optional().describe("video reference mode"),
  durationSec: z.number().int().min(1).max(30).optional().describe("clip length in seconds"),
  text: z.string().optional().describe("text note content"),
  name: z.string().optional().describe("card name"),
}).strict().describe("user-settable node settings — never status/genId/batchId/picked");
export const CompactNodeSchema = z.object({
  id: z.string().describe("node id"), type: z.string().describe("node type"), position: PointSchema,
  width: z.number().optional().describe("measured or declared width"), height: z.number().optional().describe("measured or declared height"),
  selected: z.boolean().optional().describe("selected"), data: z.record(z.string(), z.unknown()).describe("whitelisted data fields"),
});
export const CompactGraphSchema = z.object({
  canvasId: z.string().nullable().describe("open canvas id"), name: z.string().describe("canvas name"), rev: z.number().describe("store revision"),
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number() }).describe("camera"),
  nodes: z.array(CompactNodeSchema).describe("nodes"),
  edges: z.array(z.object({ id: z.string(), source: z.string(), target: z.string(), kind: z.string().optional(), slot: z.string().optional() }).describe("edge")).describe("edges"),
}).describe("the compact agent view of the open canvas");
```
(Every inner `z.number()`/`z.string()` also gets a `.describe()` — the Phase 1 described-schema walker style; the listing above abbreviates only the viewport/edge leaves.)

`src/commands/graphView.ts`:
```ts
import type { Edge, Node, Viewport } from "@xyflow/react";
const WHITELIST: Record<string, readonly string[]> = {
  asset: ["kind", "name", "status", "durationSec", "width", "height", "libraryItemId", "origin", "ephemeral", "frameClone", "liked", "error"],
  imageGen: ["prompt", "model", "aspect", "batch", "refsCollapsed", "lineId", "markId", "label"],
  videoGen: ["prompt", "videoModel", "mode", "durationSec", "batch", "refsCollapsed", "lineId", "markId", "label"],
  genImage: ["status", "error", "genId", "batchId", "prompt", "model", "aspect", "name", "picked", "liked", "stacked", "dimmed", "seq", "blobKey", "width", "height"],
  genVideo: ["status", "error", "genId", "batchId", "prompt", "videoModel", "durationSec", "name", "picked", "liked", "stacked", "dimmed", "seq", "blobKey", "posterKey", "width", "height"],
  text: ["text"],
};
export function compactGraph(nodes: Node[], edges: Edge[], meta: { canvasId: string | null; name: string; rev: number; viewport?: Viewport }) {
  return {
    canvasId: meta.canvasId, name: meta.name, rev: meta.rev, viewport: meta.viewport ?? { x: 0, y: 0, zoom: 1 },
    nodes: nodes.map((n) => {
      const keep = WHITELIST[n.type ?? ""] ?? [];
      const data: Record<string, unknown> = {};
      for (const k of keep) if ((n.data as Record<string, unknown>)[k] !== undefined) data[k] = (n.data as Record<string, unknown>)[k];
      const width = n.measured?.width ?? (typeof n.width === "number" ? n.width : undefined);
      const height = n.measured?.height ?? (typeof n.height === "number" ? n.height : undefined);
      return { id: n.id, type: n.type ?? "unknown", position: { x: n.position.x, y: n.position.y }, ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}), ...(n.selected ? { selected: true } : {}), data };
    }),
    edges: edges.map((e) => { const d = (e.data ?? {}) as { kind?: string; slot?: string }; return { id: e.id, source: e.source, target: e.target, ...(d.kind ? { kind: d.kind } : {}), ...(d.slot ? { slot: d.slot } : {}) }; }),
  };
}
```

`src/commands/hooks.ts`:
```ts
/** App-side wiring of the kernel bus: probes, the undo snapshot, and the Phase-2 event stub (terminal). */
import type { CommandBus } from "../kernel/commands/bus";
import { canvasStore } from "../state/canvasStore";
import { useProjects } from "../projects/projectsStore";
import { term } from "../terminal/terminalStore";
import type { KernelErrorLike } from "../kernel/protocol/errors";

export function installBusHooks(bus: CommandBus): void {
  bus.setHooks({
    availability: () => {
      const projectOpen = useProjects.getState().activeId !== null;
      return { projectOpen, canvasOpen: projectOpen && canvasStore.getState().id !== null }; // C3: never trust canvasStore.id alone
    },
    snapshot: () => canvasStore.getState().snapshot(),
    context: () => {
      const c = canvasStore.getState().id; const p = useProjects.getState().activeId;
      return { ...(c ? { canvasId: c } : {}), ...(p ? { projectId: p } : {}) };
    },
    log: (level, tag, text, detail) => term[level](tag, text, detail),
    // Phase 3 replaces this with the event hub; until then completed/failed go to the Terminal.
    emit: (name, payload) => {
      const p = payload as { name?: string; durationMs?: number; source?: string; error?: KernelErrorLike; canvasId?: string };
      if (name === "command.completed") term.debug("cmd", `${p.name} · ${p.durationMs} ms · ${p.source}`);
      else if (name === "command.failed") {
        const soft = p.error && ["NOT_AVAILABLE", "BAD_PARAMS", "UNKNOWN_COMMAND", "SINGLE_CANVAS", "EMPTY_CLIPBOARD", "CATEGORY_DISABLED"].includes(p.error.code);
        (soft ? term.warn : term.error)("cmd", `${p.name} failed: ${p.error?.message ?? "?"}`, p.error?.detail);
      } else if (name === "canvas.changed") term.debug("canvas", `changed ${p.canvasId}`);
    },
  });
}
```

`src/commands/defs/canvas.ts` — the registrations (params schemas shown in full; handler bodies are the one-liners named):
```ts
import { z } from "zod";
import type { CommandBus } from "../../kernel/commands/bus";
import { KernelError } from "../../kernel/protocol/errors";
import { canvasStore } from "../../state/canvasStore";
import { ingestFiles, importViaPicker } from "../../state/controller";
import { copySelection, hasClipboard, pasteGraph } from "../../canvas/clipboard";
import { getRf } from "../../canvas/rfInstance";
import { appendedPrompt } from "../../gen/batchOps";
import { DroppedFileSchema, GenParamsPatchSchema, NodeIdsSchema, PointSchema } from "../schemas";

const nodes = () => canvasStore.getState().nodes;
const requireNode = (id: string) => { const n = nodes().find((x) => x.id === id); if (!n) throw new KernelError("NOT_FOUND", `No node "${id}" on the open canvas.`, "graph.get lists the node ids."); return n; };
const requireNodes = (ids: string[]) => { const missing = ids.filter((id) => !nodes().some((n) => n.id === id)); if (missing.length) throw new KernelError("NOT_FOUND", `Unknown node id(s): ${missing.join(", ")}.`, "graph.get lists the node ids."); };
const screenCenter = () => ({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
const centerFlow = () => getRf()?.screenToFlowPosition(screenCenter()) ?? { x: 0, y: 0 };
const selectOnly = (ids: string[]) => canvasStore.getState().mutate((d) => ({ nodes: d.nodes.map((n) => ({ ...n, selected: ids.includes(n.id) })), edges: d.edges }), { snapshot: false });

export function registerCanvasCommands(bus: CommandBus): void {
  bus.registerCommand({ name: "canvas.ingestFiles", title: "Add files to the canvas", description: "Place media files on the canvas as asset cards (probed in the background). Use for files you already have paths for; humans usually drop or Import instead.",
    params: z.object({ files: z.array(DroppedFileSchema).min(1).describe("files to add"), origin: PointSchema.optional().describe("grid centre in flow coordinates; default: screen centre") }),
    undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ files, origin }) => ingestFiles(files, origin ?? centerFlow()));
  bus.registerCommand({ name: "canvas.importViaPicker", title: "Import…", description: "Open the native file picker and add the chosen media to the canvas.",
    params: z.object({ originClient: z.object({ x: z.number().describe("x"), y: z.number().describe("y") }).optional().describe("screen point the grid centres on; default: screen centre") }),
    undo: "internal", availableWhen: "canvasOpen", agentVisible: false },
    async ({ originClient }) => { const rf = getRf(); if (!rf) throw new KernelError("NO_CANVAS_VIEW", "The canvas is not mounted.", "Switch to the Canvas tab first."); await importViaPicker(originClient ?? screenCenter(), (p) => rf.screenToFlowPosition(p)); });
  bus.registerCommand({ name: "canvas.addGenerator", title: "Add generator", description: "Add an image or video generator card.",
    params: z.object({ kind: z.enum(["imageGen", "videoGen"]).describe("generator kind"), pos: PointSchema.optional().describe("flow position; default: screen centre") }),
    result: z.object({ nodeId: z.string().describe("the new node id") }), undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ kind, pos }) => ({ nodeId: canvasStore.getState().addGenNode(kind, pos ?? centerFlow()) }));
  bus.registerCommand({ name: "canvas.addTextNote", title: "Add text note", description: "Add a sticky note; connect it to any node to attach information.",
    params: z.object({ pos: PointSchema.optional().describe("flow position; default: screen centre") }),
    result: z.object({ nodeId: z.string().describe("the new node id") }), undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ pos }) => ({ nodeId: canvasStore.getState().addTextNode(pos ?? centerFlow()) }));
  bus.registerCommand({ name: "canvas.deleteSelection", title: "Delete selection", description: "Delete the selected nodes and edges.", params: z.object({}), undo: "internal", availableWhen: "canvasOpen", agentVisible: false },
    () => canvasStore.getState().deleteSelected());
  bus.registerCommand({ name: "canvas.deleteNodes", title: "Delete nodes", description: "Delete the given nodes and every edge touching them.",
    params: z.object({ nodeIds: NodeIdsSchema }), undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeIds }) => { requireNodes(nodeIds); selectOnly(nodeIds); canvasStore.getState().deleteSelected(); });
  bus.registerCommand({ name: "canvas.duplicateSelection", title: "Duplicate selection", description: "Clone the selected nodes (and the edges between them) 28 px down-right.",
    params: z.object({ nodeIds: NodeIdsSchema.optional().describe("select these first; default: current selection") }), undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeIds }) => { if (nodeIds) { requireNodes(nodeIds); selectOnly(nodeIds); } canvasStore.getState().duplicateSelected(); });
  bus.registerCommand({ name: "canvas.selectAll", title: "Select all", description: "Select every node and edge.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => canvasStore.getState().selectAll());
  bus.registerCommand({ name: "canvas.clearSelection", title: "Clear selection", description: "Deselect everything.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => canvasStore.getState().clearSelection());
  bus.registerCommand({ name: "canvas.undo", title: "Undo", description: "Undo the last snapshot on this canvas (last-in-first-out).", params: z.object({}), result: z.object({ applied: z.boolean().describe("false when there was nothing to undo") }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    () => { const before = canvasStore.getState().past.length; canvasStore.getState().undo(); return { applied: before > 0 }; });
  bus.registerCommand({ name: "canvas.redo", title: "Redo", description: "Redo the last undone snapshot.", params: z.object({}), result: z.object({ applied: z.boolean().describe("false when there was nothing to redo") }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    () => { const before = canvasStore.getState().future.length; canvasStore.getState().redo(); return { applied: before > 0 }; });
  bus.registerCommand({ name: "canvas.connect", title: "Connect", description: "Draw an edge between two handles; the store applies the wiring rules and refuses duplicates (REJECTED).",
    params: z.object({ source: z.string().describe("source node id"), target: z.string().describe("target node id"), sourceHandle: z.string().nullable().default(null).describe("e.g. out, note-out"), targetHandle: z.string().nullable().default(null).describe("e.g. ref, frameFirst, frameLast, in, note") }),
    result: z.object({ edgeId: z.string().describe("the new edge id") }), undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    (p) => { requireNode(p.source); requireNode(p.target); const before = canvasStore.getState().edges.map((e) => e.id); canvasStore.getState().onConnect(p); const after = canvasStore.getState().edges; if (after.length === before.length) throw new KernelError("REJECTED", "That connection is not allowed or already exists.", "Check the handle ids and the wiring rules (edgeRules.isValidConnection)."); return { edgeId: after[after.length - 1].id }; });
  bus.registerCommand({ name: "canvas.deleteEdge", title: "Delete connection", description: "Remove one edge by id.", params: z.object({ edgeId: z.string().describe("edge id") }), undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ edgeId }) => { if (!canvasStore.getState().edges.some((e) => e.id === edgeId)) throw new KernelError("NOT_FOUND", `No edge "${edgeId}".`, "graph.get lists the edge ids."); canvasStore.getState().mutate((d) => ({ nodes: d.nodes, edges: d.edges.filter((e) => e.id !== edgeId) })); });
  bus.registerCommand({ name: "canvas.copySelection", title: "Copy", description: "Copy the selection (and its whole workflow) to the in-app clipboard.", params: z.object({}), undo: "none", availableWhen: "canvasOpen", agentVisible: true }, () => copySelection());
  bus.registerCommand({ name: "canvas.pasteGraph", title: "Paste", description: "Paste the copied selection or its whole workflow at a flow position, with fresh ids.",
    params: z.object({ which: z.enum(["selection", "workflow"]).default("selection").describe("which reading"), at: PointSchema.optional().describe("top-left of the pasted group; default: screen centre") }),
    undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ which, at }) => { if (!hasClipboard()) throw new KernelError("EMPTY_CLIPBOARD", "Nothing has been copied yet.", "Run canvas.copySelection first."); pasteGraph(which, at ?? centerFlow()); });
  bus.registerCommand({ name: "canvas.setNodeParams", title: "Set node settings", description: "Change generator settings (model, aspect, batch, video model, mode, duration) or a note's text / a card's name. Not undoable (matches the settings pills).",
    params: z.object({ nodeIds: NodeIdsSchema, patch: GenParamsPatchSchema }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeIds, patch }) => { requireNodes(nodeIds); for (const id of nodeIds) canvasStore.getState().updateNodeData(id, patch); });
  bus.registerCommand({ name: "canvas.commitPrompt", title: "Set prompt", description: "Replace a generator's prompt (one undo step when it changed).",
    params: z.object({ nodeId: z.string().describe("generator id"), prompt: z.string().describe("the new prompt") }), undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ nodeId, prompt }) => { requireNode(nodeId); canvasStore.getState().commitPrompt(nodeId, prompt); });
  bus.registerCommand({ name: "canvas.renameNode", title: "Rename card", description: "Rename a card; a Library twin (libraryItemId) is renamed too.",
    params: z.object({ nodeId: z.string().describe("node id"), name: z.string().min(1).describe("new name") }), undo: "none", availableWhen: "canvasOpen", agentVisible: true },
    async ({ nodeId, name }) => { const node = requireNode(nodeId); canvasStore.getState().updateNodeData(nodeId, { name }); const libId = (node.data as { libraryItemId?: string }).libraryItemId; if (libId) { const { useLibrary } = await import("../../library/libraryStore"); useLibrary.getState().updateItem(libId, { name }); } });
  bus.registerCommand({ name: "canvas.appendPrompts", title: "Append to prompts", description: "Append text to the end of every listed generator's prompt (one undo step).",
    params: z.object({ genIds: NodeIdsSchema, text: z.string().min(1).describe("text to append") }), undo: "internal", availableWhen: "canvasOpen", agentVisible: true },
    ({ genIds, text }) => { requireNodes(genIds); canvasStore.getState().snapshot(); for (const id of genIds) { const cur = (nodes().find((n) => n.id === id)?.data as { prompt?: string })?.prompt ?? ""; canvasStore.getState().updateNodeData(id, { prompt: appendedPrompt(cur, text.trim()) }); } });
}
```

`src/commands/defs/gen.ts` — same pattern over `generateImages/generateVideos` (`gen.run {genId}`: branch on `node.type`, else `BAD_PARAMS`-style `KernelError("NOT_A_GENERATOR")`; **never** passes `instant`), `newGenFromImage/newVideoFromMedia` (`gen.newGeneratorFrom {sourceId, kind}`), `addRefUploads` (`gen.addReferenceUploads {genId}`, `agentVisible:false`), `setFrameUpload` (`gen.setFrameUpload {genId, slot}`, `agentVisible:false`), `assignFrame` (`gen.assignFrame {sourceId, slot}` — description states it targets the *selected* video generators; `requireNode(sourceId)`), `assignFrameFromSpec` (`gen.assignFrameFromSpec {spec: FrameSpecSchema, slot: first|last|ingredient}`), `spawnFrameGens` (`gen.spawnFrameGenerators {imageIds, slot}`), `spawnIngredientGens` (`gen.spawnIngredientGenerators {imageIds, kind, mode:"one"|"each"}` → `per`), `rearrange` (`gen.rearrange {nodeIds?}` → default = selected ids, else all ids — CanvasActions.tsx:15-17), `togglePick/toggleLike/expandStackFor` (`{nodeId}`, `undo:"none"`), `expandBatch/recollapseBatch/deleteUnpicked` (`{genId, batchId}`; `deleteUnpicked` is `internal`), `expandRefs/collapseRefs` (`{genId}`, `none`). All `availableWhen:"canvasOpen"`; every id validated with `requireNode`.

`src/commands/defs/workspace.ts`: `workspace.createCanvas {}` → `await createCanvas()` → `{ canvasId: canvasStore.getState().id }` (`projectOpen`); `workspace.switchCanvas {canvasId}` → validate against `useApp.getState().canvases` (`NOT_FOUND`) → `switchToCanvas`; `workspace.duplicateCanvas {}`; `workspace.deleteCanvas {mode: enum default "purge"}` → if `mode==="safe" && useApp.getState().canvases.length < 2` throw `SINGLE_CANVAS` → capture `targetId` (left project neighbour) → `await deleteActiveCanvas(mode)` → `ctx.emit("canvas.changed", { canvasId: targetId })` when safe, and `ctx.emit("canvas.opened", { canvasId: canvasStore.getState().id })`; description spells out: safe also re-files the Library's canvas root (`retargetCanvasRoot`), purge deletes the canvas's library items (`purgeCanvasRoot`), and it is **not undoable** (the target is edited in storage while closed; `loadDoc` clears history); `workspace.renameCanvas {name: trim min 1 max 200}`; `workspace.jumpToCanvas {index int ≥1}` (`NOT_FOUND` past the end); `workspace.cycleCanvas {dir: 1|-1}`; `workspace.list {}` (query: `{ projectId, activeId, canvases: [{id,name,updatedAt}] }` from `useApp`).

`src/commands/defs/project.ts`: `project.enter {projectId}` → `useProjects.getState().projects[projectId]` or `NOT_FOUND` → `openProject(projectId)` → `await enterProject(projectId)` (`always`); `project.create {name, category: z.enum(PROJECT_CATEGORIES)}` → `null` ⇒ `CATEGORY_DISABLED` (detail lists `ENABLED_CATEGORIES`) → `{ projectId }` — does **not** enter (the gate dispatches `project.enter` next); `project.delete {projectId}` (`NOT_FOUND` pre-check; description flags destructive cascade); `project.leave {}` (`projectOpen`).

`src/commands/defs/view.ts`: `view.set {view: enum}` (`projectOpen`), `tool.set {tool: select|hand}`, `view.fitAll {}` / `view.zoomToSelection {}` / `view.zoomIn {}` / `view.zoomOut {}` / `view.zoomTo {zoom: number 0.05..2.5}` — the bodies of keymap.ts:34-41 and :82-101 move here verbatim (`getRf()?.…`; `canvasOpen`); `help.toggleCheatsheet {open?: boolean}` → `useApp.getState().toggleCheatsheet(open)`; `help.togglePalette {open?: boolean}` → `useApp.getState().togglePalette(open)`; `terminal.toggle {open?: boolean}` → `open === undefined ? toggle() : setOpen(open)`; `terminal.clear {}`. All `undo:"none"`; `help.*`/`terminal.*` `always`, `agentVisible:false` for `help.*`.

`src/commands/defs/bridges.ts` — **every handler first awaits the lazily-initialised store it reads** (`await useLibrary.getState().init()`, `await usePrompts.getState().init()`, `await useDocs.getState().init()` — all idempotent on `ready`; the stores only init when their views mount, so an agent dispatch before the tab was ever opened would otherwise see empty maps). `library.addItemToCanvas {itemId}` → `useLibrary.getState().items[itemId]` or `NOT_FOUND` → `{ nodeId: addItemToCanvas(item) }`; `library.assignItemFrame {itemId, slot: first|last|ingredient}` → `assignFrameFromSpec(specOfItem(item), slot)`; `library.screenshotToCanvas {itemId, sourceItemId, name, width, height}` → `{ nodeId: placeScreenshotNode(p) }` (`nodeId` nullable); `library.sendNodeToLibrary {nodeId}` → `requireNode` → pre-check the body's four silent returns as errors (`UNSUPPORTED_NODE` unless `genVideo` or a video `asset`; `NOT_READY` unless `status === "ready"` with a `blobKey`/`path`) → `const { sendToLibrary } = await import("../../library/canvasBridge"); await sendToLibrary(nodeId)` (dynamic: that module imports `@tauri-apps/plugin-fs` at top level); `prompts.sendImageToCanvas {promptId, imageId, versionId?}` → `usePrompts.getState().prompts[promptId]` → find the image across `versions[].images` (narrowed by `versionId` when given) → `NOT_FOUND` → `sendPromptImageToCanvas(img, prompt.title)`; `prompts.pickForGenerator {genId, text}` → `requireNode` → `applyPromptToGenerator` (`internal`); `docs.buildCanvases {docId}` → `useDocs.getState().docs[docId]` or `NOT_FOUND` → refuse `doc.groups.length === 0` (`EMPTY_DOC`, mirrors the button guard at DocsView.tsx:818) and `doc.projectId !== useProjects.getState().activeId` (`WRONG_PROJECT` — the canvases would be built in another project and stay invisible, controller.ts:86-98) → `const { buildDocCanvasesReport } = await import("../../docs/canvasBuilder")` → for each canvas `ctx.emit("canvas.changed", { canvasId: c.id, live: c.live, added: c.added, updated: c.updated, removed: c.removed })` → return the report (`result` schema declared). `projectOpen` for docs/prompts, `canvasOpen` for library.*.

`src/commands/defs/queries.ts`: `graph.get {}` → `compactGraph(s.nodes, s.edges, { canvasId: s.id, name: s.name, rev: s.rev, viewport: s.viewport })` with `result: CompactGraphSchema`; `system.status {}` → `{ engine: getEngineMode(), testMode: getFlowConfig().testMode, queuePending: useApp.getState().queuePending, view, projectOpen, canvasOpen, commands: bus.listCommands().length, schemaVersion: SCHEMA_VERSION }`; `commands.list {}` → `bus.listCommands({ agentVisible: true })` (result: array of `CommandDescriptorSchema`).

`src/commands/registerCore.ts`:
```ts
import { commandBus, type CommandBus } from "../kernel/commands/bus";
import { installBusHooks } from "./hooks";
import { registerCanvasCommands } from "./defs/canvas"; /* …gen, workspace, project, view, bridges, queries */

const done = new WeakSet<CommandBus>();
/** Idempotent per bus (StrictMode double-invokes effects — C2). */
export function registerCoreCommands(bus: CommandBus = commandBus): void {
  if (done.has(bus)) return;
  done.add(bus);
  installBusHooks(bus);
  registerCanvasCommands(bus); registerGenCommands(bus); registerWorkspaceCommands(bus); registerProjectCommands(bus);
  registerViewCommands(bus); registerBridgeCommands(bus); registerQueryCommands(bus);
}
```

`src/state/appStore.ts`: add `paletteOpen: boolean;` `togglePalette: (open?: boolean) => void;` (`paletteOpen: false`, `togglePalette: (open) => set((s) => ({ paletteOpen: open ?? !s.paletteOpen }))`).

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run tests/coreCommands.test.ts tests/graphView.test.ts` then `npm run check`.
If `registerCore` fails to load in Node because of a top-level Tauri import somewhere, move that import behind `await import(…)` inside the handler (as done for `canvasBridge`) and note it in chapter 17.

- [ ] **Step 5: Commit**

```bash
git add src/commands src/state/appStore.ts tests/coreCommands.test.ts tests/graphView.test.ts
git commit -m "phase-2: register the core commands (canvas/gen/workspace/project/view/bridges/queries) over today's doorways; probes and event stub injected from app code"
```

---

### Task 7: UI call sites go through `dispatch` (+ the grep gate)

**Files:**
- Modify: `src/BrollCanvasApp.tsx` (boot: `registerCoreCommands()` before `initApp()`), `src/canvas/DockBar.tsx`, `src/canvas/dockDrag.ts`, `src/canvas/FlowCanvas.tsx`, `src/canvas/edges/FlowEdge.tsx`, `src/canvas/nodes/ImageGenNode.tsx`, `src/canvas/nodes/VideoGenNode.tsx`, `src/canvas/nodes/GenImageNode.tsx`, `src/canvas/nodes/GenVideoNode.tsx`, `src/canvas/nodes/AssetNode.tsx`, `src/canvas/RenameBar.tsx`, `src/canvas/CanvasActions.tsx`, `src/canvas/TabsBar.tsx`, `src/canvas/TopBar.tsx`, `src/canvas/ToolsRail.tsx`, `src/canvas/LinesNav.tsx`, `src/canvas/clipboard.ts` (`pasteAt` rows dispatch), `src/prompts/PromptsView.tsx`, `src/prompts/PromptPicker.tsx`, `src/docs/DocsView.tsx`, `src/library/LibraryView.tsx`, `src/projects/ProjectGate.tsx`, `scripts/verify.sh`
- Test: `tests/commandGate.test.ts`

**Rule for every site:** `import { dispatch } from "../kernel/commands/bus";` and call `void dispatch("<name>", params)` (source defaults to `"ui"`). Where the UI needs the result (toast text, new id) use `const r = await dispatch(…); if (r.ok) …; else toast(r.error.message)`. Add one tiny helper `src/commands/ui.ts`: `export async function run(name: string, params?: unknown): Promise<CommandResult>` that dispatches and toasts `error.message` on failure — most sites use it.

- [ ] **Step 1: Write the gate test (fails until the sites are converted)**

```ts
// tests/commandGate.test.ts
import { describe, expect, it } from "vitest";
/** P2 gate: no live UI file calls a doorway function directly — they dispatch. */
const UI = import.meta.glob("/src/**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const DOORWAYS = ["ingestFiles(", "importViaPicker(", "generateImages(", "generateVideos(", "addItemToCanvas(", "sendPromptImageToCanvas(", "buildDocCanvases(",
  "spawnFrameGens(", "spawnIngredientGens(", "assignFrame(", "assignFrameFromSpec(", "deleteActiveCanvas(", "createCanvas(", "duplicateActiveCanvas(",
  "renameActiveCanvas(", "sendToLibrary(", "addRefUploads(", "setFrameUpload(", "togglePick(", "toggleLike(", "expandStackFor(", "recollapseBatch(",
  "deleteUnpicked(", "expandRefs(", "collapseRefs(", "rearrange(", "copySelection(", "pasteGraph(", "leaveProject(", "enterProject(", "deleteProject(", "createProject("];
describe("Phase 2 gate — UI dispatches, never calls doorways", () => {
  it("no .tsx outside src/commands/ calls a doorway function", () => {
    const offenders: string[] = [];
    for (const [file, src] of Object.entries(UI)) {
      if (file.startsWith("/src/commands/")) continue;
      for (const d of DOORWAYS) {
        const re = new RegExp(`(?<![\\w.])${d.replace("(", "\\(")}`);
        if (re.test(src) && !new RegExp(`function ${d.replace("(", "\\(")}`).test(src)) offenders.push(`${file}: ${d}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
```
(`takeScreenshot` stays defined in LibraryView.tsx; it is not in the list because the command wraps only its node-insert half.)

- [ ] **Step 2: Run — FAIL** with a list of offenders (that list is the worklist).

- [ ] **Step 3: Convert each site**

| File | Before | After |
| --- | --- | --- |
| `BrollCanvasApp.tsx:49-54` | `void initApp()` | `registerCoreCommands(); void initApp();` |
| `DockBar.tsx:18-22, :42, :81` | `addGenNode(kind, pos)`, `addTextNode`, `importViaPicker(…)` | `run("canvas.addGenerator", { kind })`, `run("canvas.addTextNote")`, `run("canvas.importViaPicker")` (defaults = screen centre); `setTool` → `run("tool.set", { tool })` |
| `dockDrag.ts:53` | `addGenNode(kind, rf.screenToFlowPosition(p))` | `void dispatch("canvas.addGenerator", { kind, pos: rf.screenToFlowPosition(p) })` |
| `FlowCanvas.tsx` batchItems :70-73, :82-84, :98-102, :119-120, :132-133 | `updateNodeData` loops | one `run("canvas.setNodeParams", { nodeIds, patch })` per row (keep the `plan*` selection + the `log("batch", …)`) |
| `FlowCanvas.tsx:139-142` + PromptAppendModal :190-201 | manual snapshot + loop | modal `apply` → `run("canvas.appendPrompts", { genIds: target.ids, text })` |
| `FlowCanvas.tsx:154-175` | `assignFrame`, `generateImages/Videos` | `run("gen.assignFrame", { sourceId: img.id, slot })`; "Run all" → `for (const g of genSel) void dispatch("gen.run", { genId: g.id })` |
| `FlowCanvas.tsx:311-314` | `expandStackFor`, `recollapseBatch` | `run("gen.expandStack", { nodeId })`, `run("gen.recollapseBatch", { genId, batchId })` |
| `FlowCanvas.tsx:329-342` | ctx menu rows | `gen.expandStack`, `gen.deleteUnpicked`, `library.sendNodeToLibrary` |
| `FlowCanvas.tsx:353-371` | spawn rows | `gen.spawnFrameGenerators { imageIds, slot }`, `gen.spawnIngredientGenerators { imageIds, kind, mode }` |
| `FlowCanvas.tsx:372-387` | Delete / Rearrange | `run("canvas.deleteNodes", { nodeIds: scope })` (drop the pre-select mutate), `run("gen.rearrange", { nodeIds: scope })` |
| `FlowCanvas.tsx:396` | `ingestFiles(files, pos)` | `void dispatch("canvas.ingestFiles", { files, origin: rf.screenToFlowPosition(client) })` |
| `FlowCanvas.tsx:411` `onConnect={onConnect}` | store action | `onConnect={(c) => void dispatch("canvas.connect", c)}`; `onConnectEnd` :461 same |
| `FlowCanvas.tsx:416-427` selection menu | `deleteSelected`, `rearrange` | `canvas.deleteSelection`, `gen.rearrange { nodeIds }` |
| `FlowCanvas.tsx:428-442` edge menu | mutate | `run("canvas.deleteEdge", { edgeId: edge.id })` |
| `FlowCanvas.tsx:465-474` pane menu | `addTextNode(pos)` | `run("canvas.addTextNote", { pos })` |
| `edges/FlowEdge.tsx:94-98` | mutate | `const removeEdge = () => void dispatch("canvas.deleteEdge", { edgeId: id });` |
| `ImageGenNode.tsx:68-69, :80, :84-88, :120, :127, :152, :183, :195` | `patch`, `commitPrompt`, `deleteNode`, refs chip, Run | `patch = (p) => void dispatch("canvas.setNodeParams", { nodeIds: [id], patch: p })`; `commitPrompt = () => void dispatch("canvas.commitPrompt", { nodeId: id, prompt })`; `deleteNode = () => void dispatch("canvas.deleteNodes", { nodeIds: [id] })`; chip → `gen.expandRefs`/`gen.collapseRefs`; Run → `run("gen.run", { genId: id })`; ref handle :214 → `gen.addReferenceUploads` |
| `VideoGenNode.tsx:96-97, :107, :113, :117-121, :155, :170, :196, :212, :241, :257, :282, :298, :314` | same set + `pickModel`, frame handles | same; `pickModel` → `setNodeParams { videoModel, durationSec: clampDuration(…) }`; handles → `gen.setFrameUpload { genId, slot }` |
| `GenImageNode.tsx:75, :100` / `GenVideoNode.tsx:86, :111` / `AssetNode.tsx:82` | `toggleLike`, `togglePick` | `gen.toggleLike { nodeId }`, `gen.togglePick { nodeId }` |
| `RenameBar.tsx:21-27` | `updateNodeData` + library update | `run("canvas.renameNode", { nodeId, name: val })` then `setRenamingNode(null)` |
| `CanvasActions.tsx:14-19` | `rearrange(ids)` | `run("gen.rearrange")` (handler applies the selection-or-all rule) + the same toast |
| `TabsBar.tsx:25, :36, :60, :65, :77, :86` | controller calls | `workspace.renameCanvas`, `workspace.switchCanvas { canvasId }`, `workspace.createCanvas`, `workspace.duplicateCanvas`, `workspace.deleteCanvas { mode }` (the error toast from `run` covers `SINGLE_CANVAS`) |
| `TopBar.tsx:14, :29-45` | `leaveProject`, `setView` | `project.leave`, `view.set { view }` |
| `ToolsRail.tsx:100, :141-148` | `useTerminal.toggle`, `addItemToCanvas`, `assignFrameFromSpec` | `terminal.toggle`, `library.addItemToCanvas { itemId: item.id }`, `library.assignItemFrame { itemId, slot }` |
| `LinesNav.tsx:41` | `switchToCanvas(meta.id)` | `await dispatch("workspace.switchCanvas", { canvasId: meta.id })` |
| `clipboard.ts:112-126` `pasteAt` | `pasteGraph(...)` ×3 | `void dispatch("canvas.pasteGraph", { which, at })` ×3 (keyboard chooser stays here) |
| `PromptsView.tsx:184` | `sendPromptImageToCanvas(img, title)` | `run("prompts.sendImageToCanvas", { promptId, imageId: img.id })` |
| `PromptPicker.tsx:91-102` | closure | generator branch → `run("prompts.pickForGenerator", { genId: picker.genId, text })`; docs branch unchanged (`patchMasterPrompt` is Documents-tab state, not a canvas mutation — stated in chapter 17) |
| `DocsView.tsx:815-827` | dynamic import + `buildDocCanvases(doc)` | `const r = await dispatch("docs.buildCanvases", { docId: doc.id }); toast(r.ok ? \`Canvases built — ${(r.value as {summary:string}).summary}\` : r.error.message)` |
| `LibraryView.tsx` (Task 5's `placeScreenshotNode` call) | direct | `const r = await dispatch("library.screenshotToCanvas", { itemId: id, sourceItemId: item.id, name, width: video.videoWidth, height: video.videoHeight }); const placed = r.ok && (r.value as {nodeId:string|null}).nodeId;` |
| `ProjectGate.tsx:29-37, :64` | `openProject`+`enterProject`, `createProject`, `deleteProject` | `run("project.enter", { projectId })`; `create` → `const r = await dispatch("project.create", { name, category }); if (r.ok) void dispatch("project.enter", { projectId: (r.value as {projectId:string}).projectId }); else toast(r.error.message)`; `run("project.delete", { projectId })` |

`scripts/verify.sh` — after the ClipPilot gate add:
```sh
echo "== Phase 2 gate: UI files dispatch, never call doorways directly"
if grep -rnE "(^|[^\w.])(ingestFiles|importViaPicker|generateImages|generateVideos|addItemToCanvas|sendPromptImageToCanvas|buildDocCanvases|spawnFrameGens|spawnIngredientGens|assignFrameFromSpec|deleteActiveCanvas|sendToLibrary)\(" src --include=*.tsx | grep -v "^src/commands/" | grep -v "function \(ingestFiles\|takeScreenshot\)"; then echo "FAIL: a UI file calls a doorway directly"; exit 1; fi
```

- [ ] **Step 4: Run — PASS**

Run: `npm run check` (gate test green, tsc green) and `npm run build`.

- [ ] **Step 5: Commit** (two commits are fine: canvas-side sites, then tab-side sites)

```bash
git commit -m "phase-2: canvas UI dispatches commands (dock, context menus, cards, edges, rename, rearrange)"
git commit -m "phase-2: tabs, gate, library, prompts and docs dispatch commands; verify.sh + commandGate test enforce it (I12)"
```

---

### Task 8: Keyboard through the bus (P2.4)

**Files:**
- Modify: `src/shortcuts/keymap.ts`, `src/shortcuts/useShortcuts.ts`, `src/shortcuts/Cheatsheet.tsx` (hint text), `src/docs/SettingsView.tsx` (no change needed if it reads `KEY_ACTIONS` by id)
- Test: `tests/keymap.test.ts` (add cases; existing ones untouched)

- [ ] **Step 1: Add the failing tests to `tests/keymap.test.ts`**

```ts
import { KEY_ACTIONS, dispatchShortcut, SHORTCUTS } from "../src/shortcuts/keymap";
import { COMMAND_NAME_RE } from "../src/kernel/protocol/commands";

describe("keymap dispatches through the bus (Phase 2)", () => {
  it("every SHORTCUTS action and the Ctrl+digit path run without a registered bus (they dispatch by name; failures are values)", () => {
    for (const s of SHORTCUTS) expect(() => s.action()).not.toThrow();
    expect(dispatchShortcut(ev({ key: "3", ctrlKey: true }))).toBe(true);
  });
  it("KEY_ACTIONS canvas ids are command names; editor ids stay local transport keys", () => {
    expect(KEY_ACTIONS.map((a) => a.id).filter((id) => id.startsWith("canvas."))).toEqual(["canvas.deleteSelection", "canvas.copySelection", "canvas.pasteGraph"]);
    for (const a of KEY_ACTIONS) expect(a.id).toMatch(COMMAND_NAME_RE);
  });
  it("the palette row is display-only in the table (handled before the canvas gate) and lives in Help", () => {
    const k = find("Ctrl + K");
    expect(k.group).toBe("Help");
    expect(k.match(ev({ key: "k", ctrlKey: true }))).toBe(false);
  });
});
```
Also add to the existing matching test nothing — the `groups` assertion (`["Canvases","Edit","Help","Tools","View"]`) must still pass.

- [ ] **Step 2: Run — FAIL**.

- [ ] **Step 3: Rewrite `keymap.ts`**

- Imports become: `import { useApp } from "../state/appStore"; import { dispatch } from "../kernel/commands/bus";` (drop `canvasStore`, `controller`, `getRf` — their bodies moved to `view.*` commands in Task 6).
- Helper: `const key = (name: string, params?: unknown) => () => void dispatch(name, params, { source: "keyboard" });`
- Table actions: V → `key("tool.set", { tool: "select" })`; H → `key("tool.set", { tool: "hand" })`; F → `key("view.fitAll")`; Z → `key("view.zoomToSelection")`; Ctrl+= → `key("view.zoomIn")`; Ctrl+- → `key("view.zoomOut")`; Ctrl+0 → `key("view.zoomTo", { zoom: 1 })`; Delete → `key("canvas.deleteSelection")`; Ctrl+A → `key("canvas.selectAll")`; Ctrl+D → `key("canvas.duplicateSelection")`; Ctrl+Z → `key("canvas.undo")`; Ctrl+Shift+Z → `key("canvas.redo")`; Esc →
  ```ts
  action: () => {
    const app = useApp.getState();
    if (app.cheatsheetOpen) return void dispatch("help.toggleCheatsheet", { open: false }, { source: "keyboard" });
    if (app.paletteOpen) return void dispatch("help.togglePalette", { open: false }, { source: "keyboard" });
    void dispatch("canvas.clearSelection", {}, { source: "keyboard" });
  },
  ```
  Ctrl+T → `key("workspace.createCanvas")`; Ctrl+Tab → `key("workspace.cycleCanvas", { dir: 1 })`; Ctrl+Shift+Tab → `{ dir: -1 }`; `?` → `key("help.toggleCheatsheet")`; new row after `?`: `{ keys: "Ctrl + K", label: "Command palette", group: "Help", match: () => false, action: () => undefined }` (comment: handled in useShortcuts before the canvas-only gate, like Esc).
- `dispatchShortcut` Ctrl+digit branch → `void dispatch("workspace.jumpToCanvas", { index: Number(e.key) }, { source: "keyboard" })`; the table row's `match` at :178 gains the same `!e.shiftKey && !e.altKey` guard so the row and the special case agree.
- `KEY_ACTIONS` ids: `canvas.deleteSelection`, `canvas.copySelection`, `canvas.pasteGraph` (labels unchanged).
- `useKeymap` initial `overrides`: after parsing, migrate once:
  ```ts
  const RENAMED: Record<string, string> = { "canvas.delete": "canvas.deleteSelection", "canvas.copy": "canvas.copySelection", "canvas.paste": "canvas.pasteGraph" };
  let changed = false;
  for (const [oldId, newId] of Object.entries(RENAMED)) if (oldId in parsed) { parsed[newId] = parsed[oldId]; delete parsed[oldId]; changed = true; }
  if (changed) localStorage.setItem("bcv:keys", JSON.stringify(parsed));
  ```
  (inside the existing try/catch; `localStorage` is guarded the same way).
- Header comment: add "Every action dispatches a command by name (Phase 2); this file never imports app code that touches `window` at import time, so `tests/keymap.test.ts` runs in Node."

`useShortcuts.ts`:
- imports: drop `copySelection`, `canvasStore` (keep `pasteAt`, `lastMouse`, `useLibrary`, `useApp`, `matchesKey`, `dispatchShortcut`, `isEditableTarget`); add `dispatch`.
- After the `isEditableTarget` return and before the Esc cascade: `if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { void dispatch("help.togglePalette", {}, { source: "keyboard" }); e.preventDefault(); return; }`
- Esc cascade: add `if (app.paletteOpen) { app.togglePalette(false); e.preventDefault(); return; }` as the first check (the palette is on every tab).
- `matchesKey(e, "canvas.copySelection")` → `void dispatch("canvas.copySelection", {}, { source: "keyboard" })`; `matchesKey(e, "canvas.pasteGraph")` → `pasteAt({ ...lastMouse })` (unchanged chooser); `matchesKey(e, "canvas.deleteSelection")` → `void dispatch("canvas.deleteSelection", {}, { source: "keyboard" })`; F2 unchanged (UI state); Space unchanged.
- Fix the stale header sentence about the right panel.

`Cheatsheet.tsx:19-22` hint: append "Ctrl+K opens the command palette on every tab."; its header comment "Press ? anywhere" becomes "Press ? on the canvas tab" (the view guard is real).

- [ ] **Step 4: Run — PASS**

Run: `npx vitest run tests/keymap.test.ts tests/coreCommands.test.ts` then `npm run check`.

- [ ] **Step 5: Commit**

```bash
git add src/shortcuts tests/keymap.test.ts
git commit -m "phase-2: keyboard dispatches commands by name; KEY_ACTIONS ids aligned with command names (override migration); Ctrl+K reserved"
```

---

### Task 9: Command palette (P2.5)

**Files:**
- Create: `src/commands/fuzzy.ts`, `src/commands/CommandPalette.tsx`
- Modify: `src/BrollCanvasApp.tsx` (mount next to `<Cheatsheet />`, also on the gate branch), `src/styles.css` (append)
- Test: `tests/fuzzy.test.ts`

- [ ] **Step 1: Failing test**

```ts
// tests/fuzzy.test.ts
import { describe, expect, it } from "vitest";
import { fuzzyScore, paramsLess } from "../src/commands/fuzzy";
import { z } from "zod";

describe("palette fuzzy match", () => {
  it("scores subsequence matches, prefers word starts, rejects non-matches", () => {
    expect(fuzzyScore("undo", "canvas.undo Undo")).toBeGreaterThan(0);
    expect(fuzzyScore("cu", "canvas.undo Undo")).toBeGreaterThan(fuzzyScore("cu", "docs.buildCanvases Build canvases"));
    expect(fuzzyScore("zzz", "canvas.undo Undo")).toBe(0);
    expect(fuzzyScore("", "anything")).toBe(1);
  });
  it("paramsLess is true when {} parses", () => {
    expect(paramsLess(z.object({}))).toBe(true);
    expect(paramsLess(z.object({ pos: z.object({ x: z.number(), y: z.number() }).optional() }))).toBe(true);
    expect(paramsLess(z.object({ genId: z.string() }))).toBe(false);
  });
});
```

- [ ] **Step 2: Run — FAIL**.

- [ ] **Step 3: Implement**

`src/commands/fuzzy.ts`:
```ts
import type { z } from "zod";
/** 0 = no match; higher = better. Subsequence match; +2 for a hit at a word/segment start, +1 for adjacency. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase(); const t = text.toLowerCase();
  if (!q) return 1;
  let ti = 0, score = 0, prev = -2;
  for (const ch of q) {
    const at = t.indexOf(ch, ti);
    if (at === -1) return 0;
    score += 1 + (at === 0 || /[\s._-]/.test(t[at - 1]) ? 2 : 0) + (at === prev + 1 ? 1 : 0);
    prev = at; ti = at + 1;
  }
  return score / (1 + t.length / 50);
}
export function paramsLess(schema: z.ZodType): boolean {
  return schema.safeParse({}).success;
}
```

`src/commands/CommandPalette.tsx`: reads `useApp((s) => s.paletteOpen)`; when open renders `<div className="modal-backdrop" onClick={close}><div className="palette" onClick={stop}>` with an autofocused input, the list = `commandBus.listCommands()` mapped to `{ d, available: commandBus.isAvailable(d.name), runnable: paramsLess(commandBus.getSpec(d.name)!.params) }`, filtered/sorted by `fuzzyScore(query, `${d.name} ${d.title}`)`, top 12; rows show title, `name` in mono, a gray "needs parameters" badge when `!runnable`, dimmed when `!available` (title tooltip "not available now"); ↑/↓ move, Enter → if `runnable && available` `void dispatch(name, {}, { source: "ui" })` then `togglePalette(false)`; Esc closes. Subscribes to `useApp.paletteOpen` only (the list is computed on open). Mount in `BrollCanvasApp` both inside the provider tree (after `<Cheatsheet />`) and in the gate branch (agents and users can open a project from the palette: `project.enter` needs params though — the gate palette is mostly `system.status`/`terminal.*`; keep it mounted for consistency).

`styles.css` (append):
```css
/* ---- Command palette (Phase 2) ---- */
.palette { width: min(560px, 92vw); background: var(--panel); border: 1px solid var(--border-strong); border-radius: 14px; box-shadow: var(--shadow); padding: 10px; }
.palette input { width: 100%; box-sizing: border-box; background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-size: 13px; outline: none; }
.palette-list { max-height: 60vh; overflow: auto; margin-top: 8px; }
.palette-row { display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 8px; color: var(--text-dim); cursor: pointer; }
.palette-row.on { background: rgba(255, 255, 255, 0.06); color: var(--text); }
.palette-row.off { opacity: 0.45; cursor: default; }
.palette-row .name { font-family: ui-monospace, monospace; font-size: 11px; color: var(--text-faint); }
.palette-row .badge { font-size: 10px; color: var(--text-faint); border: 1px solid var(--border); border-radius: 6px; padding: 1px 6px; }
.palette-empty { padding: 12px; color: var(--text-faint); font-size: 12px; }
```

- [ ] **Step 4: Run — PASS** (`npm run check`, `npm run build`).

- [ ] **Step 5: Commit**

```bash
git add src/commands/fuzzy.ts src/commands/CommandPalette.tsx src/BrollCanvasApp.tsx src/styles.css tests/fuzzy.test.ts
git commit -m "phase-2: Ctrl+K command palette over listCommands() (humans see what agents will see)"
```

---

### Task 10: Terminal "Actions" chip (P2.6)

**Files:**
- Create: `src/terminal/ActionsPanel.tsx`
- Modify: `src/terminal/TerminalPanel.tsx` (a `tab` state, an "Actions" chip beside the level chips), `src/styles.css`

- [ ] **Step 1: Implement `ActionsPanel`**

```tsx
import { useSyncExternalStore } from "react";
import { Undo2 } from "lucide-react";
import { commandBus, dispatch } from "../kernel/commands/bus";
import { useCanvas } from "../state/canvasStore";

function useActionLog() {
  return useSyncExternalStore(commandBus.actionLog.subscribe, commandBus.actionLog.entries, commandBus.actionLog.entries);
}
const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour12: false });
const summary = (p: unknown) => { try { const s = JSON.stringify(p); return s === "{}" ? "" : s.slice(0, 80); } catch { return ""; } };

export function ActionsPanel() {
  const entries = useActionLog();
  const canvasId = useCanvas((s) => s.id);
  const pastLen = useCanvas((s) => s.past.length);
  const newest = [...entries].reverse();
  const undoable = newest.find((e) => e.ok && e.undo !== "none" && e.ctx?.canvasId === canvasId);
  const canUndo = !!undoable && pastLen > 0;
  return (
    <div className="actions-body">
      {newest.length === 0 && <div className="term-empty">Commands you run will be listed here.</div>}
      {newest.map((e) => (
        <div key={e.id} className={`actions-row ${e.ok ? "" : "err"}`} title={e.error ? `${e.error.code}: ${e.error.message}${e.error.detail ? `\n${e.error.detail}` : ""}` : summary(e.params)}>
          <span className="term-time">{time(e.ts)}</span>
          <span className={`actions-src src-${e.source}`}>{e.source}</span>
          <span className="actions-name">{e.name}</span>
          <span className="actions-ms">{e.durationMs} ms</span>
          <span className="actions-ok">{e.ok ? "ok" : e.error?.code ?? "error"}</span>
          {e === undoable && (
            <button className="chip-btn" disabled={!canUndo} title="Undo is last-in-first-out: this reverts the most recent snapshot on this canvas, which may belong to a later action (a drag, a Run…)" onClick={() => void dispatch("canvas.undo", {}, { source: "ui" })}>
              <Undo2 size={11} /> Undo
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
```
`TerminalPanel.tsx`: `const [tab, setTab] = useState<"log" | "actions">("log");` an extra chip after the level chips: `<button className={`term-chip ${tab === "actions" ? "on" : ""}`} onClick={() => setTab(tab === "actions" ? "log" : "actions")}>Actions</button>`; body: `tab === "actions" ? <ActionsPanel /> : <existing list>`. CSS: `.actions-body { overflow: auto; padding: 6px 10px; font-family: ui-monospace, monospace; font-size: 11px; } .actions-row { display: flex; gap: 8px; align-items: center; padding: 2px 0; color: var(--text-dim); } .actions-row.err .actions-ok { color: var(--danger, #e56a6a); } .actions-src { font-size: 9px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-faint); flex: 0 0 52px; } .actions-name { color: var(--accent); } .actions-ms { color: var(--text-faint); margin-left: auto; }`.

- [ ] **Step 2: Run** `npm run check && npm run build` — PASS.

- [ ] **Step 3: Commit**

```bash
git add src/terminal/ActionsPanel.tsx src/terminal/TerminalPanel.tsx src/styles.css
git commit -m "phase-2: Terminal Actions chip renders the kernel action log with LIFO Undo"
```

---

### Task 11: Docs, skills, handbook catalog test, gate, review

**Files:**
- Create: `docs/handbook/command-catalog.md`, `tests/commandCatalog.test.ts`
- Modify: `docs/handbook/{index,commands,errors}.md`, `docs/architecture/17-kernel-and-plugins.md`, `docs/architecture/07-every-way-a-node-gets-onto-the-canvas.md` (new §3.2 + §5.5 + §8.5/8.7), `docs/architecture/04-the-core-state-controller-and-storage.md` §5.6(b) note, `docs/architecture/09-…terminal.md` (Actions chip), `docs/architecture/15-shortcuts-tests-and-styling.md` §5.1/§5.2/§5.5, `docs/architecture/16-glossary.md`, `.claude/skills/bcv-kernel/SKILL.md`, `.claude/skills/bcv-plugin-author/SKILL.md`, `CLAUDE.md`, `CHANGELOG.md`

- [ ] **Step 1: Catalog + its drift test**

`docs/handbook/command-catalog.md`: frontmatter (`name: bcv-handbook-command-catalog`, third-person description) + one table per namespace: `| Command | Params | Undo | Available | Agent | What it does |` for every command registered in Task 6 (copy titles/descriptions from the specs).

```ts
// tests/commandCatalog.test.ts
import { describe, expect, it } from "vitest";
import { createCommandBus } from "../src/kernel/commands/bus";
import { registerCoreCommands } from "../src/commands/registerCore";
const CATALOG = import.meta.glob("/docs/handbook/command-catalog.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
describe("handbook command catalog", () => {
  it("names every registered command (docs currency, I14)", () => {
    const bus = createCommandBus(); registerCoreCommands(bus);
    const md = Object.values(CATALOG)[0];
    const missing = bus.listCommands().map((d) => d.name).filter((n) => !md.includes(`\`${n}\``));
    expect(missing).toEqual([]);
  });
});
```
(Vite's glob can read outside `src/` when the path is absolute from the project root — verify; if it cannot, put the catalog under `src/commands/docs/catalog.md` and link it from the handbook.)

- [ ] **Step 2: Handbook**

`commands.md`: add "## The bus (Phase 2)" — the pipeline diagram (lookup → guard → parse → boundary snapshot → handler → result check → events → action log), `dispatch(name, params, { source })`, the error-code table (`UNKNOWN_COMMAND`, `NOT_AVAILABLE`, `BAD_PARAMS`, `BAD_RESULT`, `COMMAND_EXISTS`, `NOT_FOUND`, `REJECTED`, `EMPTY_CLIPBOARD`, `SINGLE_CANVAS`, `CATEGORY_DISABLED`, `NO_CANVAS_VIEW`), how to register (`bus.registerCommand(spec, handler)` from an app-side file), `undo` rules with the guard, the I12 exempt list, and a link to the catalog. `index.md` table: commands row → "Phase 2: bus live"; add the catalog row. `errors.md`: the new codes.

- [ ] **Step 3: Guide chapters**

- Chapter 17: "### Phase 2 — The command bus (2026-08-29)" migration log (files created/moved, `SCHEMA_VERSION` 4, the store reset, the key-id migration, tests count), a "Vocabulary (Phase 2)" table (`dispatch`, `CommandBus`, `BusHooks`, action log, `noteSnapshot`, `compactGraph`, palette, Actions chip), decision rows D1–D10 plus: `src/commands/` folder location, `noteSnapshot` design (sync window only), `canvas.setNodeParams` whitelist, `gen.run` never exposes `instant`, dynamic import of `canvasBridge`, `docs.buildCanvases` emits per-canvas events and refuses other-project docs, bridge handlers `await` lazy store inits, palette on the gate, the Documents master-prompt branch of the prompt picker stays direct (Documents-tab state; Phase 7 owns tab commands). **Known, not fixed (logged):** the Library editor's capture-phase Ctrl+A / Ctrl+D handlers do not stop propagation, so with the editor open on the canvas tab they also select-all / duplicate on the canvas (useShortcuts.ts:66's comment has no code behind it); `ToolsRail.specOf` and `canvasBuilder.itemAbsPath` resolve a Library item's path two different ways.
- Chapter 07: new "### 3.2 Doorway → command (Phase 2)" table mapping every row of §3.1 to its command name (row 6 → `gen.newGeneratorFrom`, row 17 → `workspace.deleteCanvas`); §5.5 rewritten (spawnGens now writes `defaultGenData` + `edgeRules.refEdge`; the old gotcha becomes history); §8 items 5 and 7 marked fixed (Phase 2), item 21 notes D1; §7 recipe step 3 gains "register a command in `src/commands/defs/` and dispatch from the UI".
- Chapter 04 §5.6(b): one paragraph before the table — "Since Phase 2 the UI reaches these through `dispatch("workspace.…")`; the functions are unchanged." `leaveProject` bullet: mentions `canvasStore.reset()`; `deleteActiveCanvas` gotcha (index is global) → resolved (D1).
- Chapter 09 (terminal section): the Actions chip and the `cmd` tag lines.
- Chapter 15 §5.1: actions dispatch by name, the `Ctrl + K` row, `KEY_ACTIONS` ids; §5.2: the Ctrl+K and palette-Esc steps in the order table; §5.5: the new test files.
- Chapter 16: `command`, `dispatch`, `command bus`, `action log`, `availability probe`, `command palette`, `compact graph`.
- `01-the-big-picture.md` §5 folder map: `src/commands/` and `src/kernel/commands/` rows.

- [ ] **Step 4: Skills, CLAUDE.md, CHANGELOG**

- `bcv-kernel/SKILL.md`: a "## The command bus (Phase 2)" section — how to add a command (spec fields, `undo` choice table, `requireNode` pattern, `agentVisible:false` for pickers, never import `src/commands/` from `keymap.ts`), the I12 exempt list pointer, "run `tests/commandGate.test.ts` mentally: UI never calls a doorway".
- `bcv-plugin-author/SKILL.md` item 2: plugin commands are `CommandSpec`s registered through the host (Phase 7) — same fields as `src/commands/defs/*`.
- `CLAUDE.md`: the I12 line gains "(exempt classes: see docs/handbook/commands.md → I12 scope)".
- `CHANGELOG.md`: "## Phase 2 — The command bus" bullets.

- [ ] **Step 5: Link check + gate**

Run: `node <scratchpad>/checklinks.mjs docs/architecture` → 0 broken; `bash scripts/verify.sh` → `PASS: gate green`.

- [ ] **Step 6: Commit**

```bash
git add docs .claude CLAUDE.md CHANGELOG.md tests/commandCatalog.test.ts
git commit -m "phase-2: docs currency — handbook bus + catalog (drift-tested), guide 01/04/07/09/15/16/17, skills, changelog (I14)"
```

- [ ] **Step 7: Three-lens review (as in Phase 1)**

Workflow with three agents — *spec conformance* (P2.1–P2.6 + gate list), *tests & Node-safety* (assertions not weakened, keymap Node-safe, StrictMode idempotence, `useSyncExternalStore` contract), *design* (error codes, undo modes per command, action-log privacy: no secrets in params, palette UX) — then apply must-fixes, commit `phase-2: review fixes (…)`, re-run `verify.sh`, update the memory file.

**Manual smokes (user):** Chrome — every reachable ch. 07 doorway (23 rows) works; `Ctrl+K` on each tab; Actions chip shows entries and Undo works; a failed command shows a toast + a warn line. Tauri — OS drop, Import picker, hover playback.

---

## Self-review

- **Spec coverage:** P2.1 (bus, pipeline, probes, guard, action log) → Tasks 1–3; P2.2 (bypasses: safe-delete emits + documented; `docs.buildCanvases` per-canvas events; `refreshTabs` stays) → Tasks 5–6; P2.3 (every listed command incl. `canvas.deleteEdge`, `gen.assignFrame` + `FromSpec`, `gen.expandRefs/collapseRefs`, `gen.newGeneratorFrom`, `library.*`, `prompts.*`, `docs.buildCanvases`, `terminal.*`, the four queries; spawnGens fix + migration under a version bump) → Tasks 4, 6; P2.4 (both files, 8 uncovered actions get commands, Ctrl+1..9, `editor.*` stays local, id alignment, keymap stays data) → Task 8; P2.5 → Task 9; P2.6 → Task 10; Gate (grep audit as `verify.sh` + a test; `tests/commandBus.test.ts` cases: collision, near-names, BAD_PARAMS, availability after switch, boundary round-trip via factory, failures logged; `history/flowEngine/keymap` untouched-green; skills updated) → Tasks 2, 7, 11.
- **Placeholders:** the `canvasIn.ts` and `defs/gen.ts` listings say "verbatim"/"same pattern" for bodies that are copied from cited line ranges rather than retyped — the executor copies them from the cited lines; nothing else is deferred.
- **Type consistency:** `CommandCtx.ctx` is an `EventCtx`; `registerCommand` returns an unregister; `dispatch` returns `CommandResult` (discriminated on `ok`); `defaultGenData` returns `GenNodeData`; `placeScreenshotNode` returns `string | null`; `buildDocCanvasesReport` returns `BuildReport`; `KEY_ACTIONS` ids used in Task 8 match the names registered in Task 6 and asserted in `coreCommands.test.ts`.
