/**
 * Every React Flow handler of the canvas, as a MODULE function (rebuild step C1,
 * data plane R1). A handler reads what it needs from the stores at call time
 * (canvasStore / useApp .getState(), getRf()), so its identity never changes and
 * a store write never hands React Flow a new prop.
 *
 * A handler that needs a card or an edge reads the graph index
 * (`canvasIndex.current()`: nodeById, edgeById, edgesByNode, selectedIds, keys)
 * — never a scan of `getState().nodes` (rebuild step C2a).
 *
 * The gesture state the handlers share (the note being dragged from, the card a
 * drag started on, the selection before a Shift-click) is module state: only one
 * FlowCanvas exists at a time (FlowCanvas warns in development on a second mount).
 */
import type { Connection, Edge, Node, NodeChange, EdgeChange, ReactFlowInstance, Viewport } from "@xyflow/react";
import { useApp } from "../state/appStore";
import { canvasStore } from "../state/canvasStore";
import { canvasIndex } from "../state/canvasIndex";
import { dispatch } from "../kernel/commands/bus";
import { hasCommand, run } from "../commands/ui";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { isTauri } from "../platform/platform";
import { looksLikeCanvasJson } from "./canvasJson";
import { isValidConnection as edgeRuleValid } from "./edgeRules";
import { isGestureActive } from "./useGestures";
import { getRf, setRf } from "./rfInstance";
import { edgeMenu, nodeMenu, paneMenu, selectionMenu } from "./canvasMenus";
import { setCanvasRootFlag, viewportMoveEnded, viewportMoveStarted } from "./shell/lod";
import { cardAt } from "./cardAt";
import type { DroppedFile } from "../types";

/* ------------------------------------------------------------------ module gesture state */

/** the text note an arrow is being dragged from (forgiving note drops) */
let connectFrom: string | null = null;
/** the card a drag started on and where it was (a drop on the strip / a sequence card puts it back) */
let dragStart: { id: string; x: number; y: number } | null = null;
/** the selection BEFORE the click landed, so a Shift-click decides add-vs-remove itself, whatever React Flow did */
let preSelection: Set<string> = new Set();

/** a card that carries media (decided from its manifest — never a type literal) */
const isMediaNode = (n: Node) => mediaTypeOf({ id: n.id, type: n.type, data: (n.data ?? {}) as Record<string, unknown> }) !== null;

/** the minimal slice of React Flow's own store the selection-box rule writes */
export interface SelectionBoxStore {
  setState(partial: { nodesSelectionActive: boolean }): void;
}
let flowStore: SelectionBoxStore | null = null;

/** FlowCanvas binds React Flow's store once (useStoreApi); the returned function unbinds it. */
export function bindFlowStore(store: SelectionBoxStore): () => void {
  flowStore = store;
  return () => {
    if (flowStore === store) flowStore = null;
  };
}

/** The dashed group box shows only around MORE than one selected card. */
export function correctSelectionBox(): void {
  flowStore?.setState({ nodesSelectionActive: canvasIndex.current().keys.selectedCount > 1 });
}

/**
 * React Flow clears its selection box on a node click; the rule is re-asserted on EVERY change of the selected
 * ids (removals included) by the graph index's subscription — synchronously, right after the store write that
 * changed them, outside React (rebuild step C2a; onSelectionEnd runs the same rule for a rubber band).
 * FlowCanvas installs it once, after bindFlowStore; the returned function removes it.
 */
export function installSelectionBoxRule(): () => void {
  let last = canvasIndex.current().keys.selectedKey;
  correctSelectionBox();
  return canvasIndex.subscribe(() => {
    const key = canvasIndex.current().keys.selectedKey;
    if (key === last) return;
    last = key;
    correctSelectionBox();
  });
}

/** capture-phase pointerdown on the window: remember the selection before the click (Shift-click toggling) */
export function installPreSelection(): () => void {
  const onDown = () => {
    preSelection = new Set(canvasIndex.current().selectedIds);
  };
  window.addEventListener("pointerdown", onDown, true);
  return () => window.removeEventListener("pointerdown", onDown, true);
}

/* ------------------------------------------------------------------ the handlers */

export function isValidConnection(conn: Edge | Connection): boolean {
  return edgeRuleValid(conn, canvasStore.getState().nodes);
}

export function onNodesChange(changes: NodeChange[]): void {
  canvasStore.getState().onNodesChange(changes);
}

export function onEdgesChange(changes: EdgeChange[]): void {
  canvasStore.getState().onEdgesChange(changes);
}

export function onConnect(c: Connection): void {
  void dispatch("canvas.connect", c);
}

// One click = select (the Inspector shows it); double click = the Inspector with its subpanel; piles expand;
// greyed (dimmed) cards re-pile. Handled here so every card type agrees.
export function onNodeClick(e: React.MouseEvent, node: Node): void {
  if (e.shiftKey) {
    const was = preSelection.has(node.id);
    canvasStore.getState().mutate(
      (d) => ({ nodes: d.nodes.map((n) => (n.id === node.id ? { ...n, selected: !was } : n)), edges: d.edges }),
      { snapshot: false },
    );
    return;
  }
  const d = node.data as { stacked?: boolean; dimmed?: boolean; genId?: string; batchId?: string };
  if (d.stacked) return void run("gen.expandStack", { nodeId: node.id });
  if (d.dimmed && (node.type === "genImage" || node.type === "genVideo")) {
    return void run("gen.recollapseBatch", { genId: d.genId!, batchId: d.batchId! });
  }
  // FP3-1: a single click on a media card opens the Inspector alone (its subpanel closed); the selection itself is React Flow's
  if (isMediaNode(node)) void run("inspector.reveal", { sub: false });
}

export function onNodeDoubleClick(_e: React.MouseEvent, node: Node): void {
  // FP3-1: a double click opens the Inspector WITH its subpanel; fullscreen is the preview's double-click, Shift+F, or the card's button
  if (!isMediaNode(node)) return;
  void run("inspector.reveal", { sub: true });
  if (hasCommand("studio.toggleCanvasTimeline")) void run("studio.toggleCanvasTimeline", { open: true }); // 2026-09-17: the Inspector plays it, the strip under the canvas shows its timeline
}

export function onNodeContextMenu(e: React.MouseEvent, node: Node): void {
  e.preventDefault();
  useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items: nodeMenu(node, { x: e.clientX, y: e.clientY }) });
}

export function onSelectionContextMenu(e: React.MouseEvent, selNodes: Node[]): void {
  e.preventDefault();
  useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items: selectionMenu(selNodes) });
}

export function onEdgeContextMenu(e: React.MouseEvent, edge: Edge): void {
  e.preventDefault();
  useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items: edgeMenu(edge) });
}

export function onPaneContextMenu(e: React.MouseEvent | MouseEvent): void {
  e.preventDefault();
  const pos = getRf()?.screenToFlowPosition({ x: e.clientX, y: e.clientY }) ?? { x: 0, y: 0 };
  useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items: paneMenu(pos) });
}

export function onConnectStart(_e: unknown, params: { nodeId: string | null }): void {
  const src = params.nodeId ? canvasIndex.current().nodeById.get(params.nodeId) : undefined;
  connectFrom = src?.type === "text" ? params.nodeId ?? null : null;
  if (connectFrom) document.body.classList.add("noting");
  setCanvasRootFlag("connecting", true); // the node shell shows its in-ports while an arrow is dragged
}

export function onConnectEnd(event: MouseEvent | TouchEvent): void {
  document.body.classList.remove("noting");
  setCanvasRootFlag("connecting", false);
  const from = connectFrom;
  connectFrom = null;
  if (!from) return;
  // forgiving notes: dropping anywhere ON a node attaches to it
  const el = (event.target as Element | null)?.closest?.(".react-flow__node");
  const tid = el?.getAttribute("data-id");
  const idx = canvasIndex.current();
  const already = (idx.edgesByNode.get(from) ?? []).some((eid) => {
    const x = idx.edgeById.get(eid);
    return !!x && x.source === from && x.target === tid && (x.data as { kind?: string } | undefined)?.kind === "note";
  });
  if (tid && tid !== from && !already) {
    void dispatch("canvas.connect", { source: from, sourceHandle: "note-out", target: tid, targetHandle: "note" });
  }
}

export function onInit(rf: ReactFlowInstance): void {
  setRf(rf);
  rf.setViewport(canvasStore.getState().viewport);
}

export function onMoveStart(): void {
  if (isGestureActive()) return; // the engine holds the flag itself; setViewport fires these per frame
  useApp.getState().setInteracting(true);
  viewportMoveStarted(); // a drag-pan, a touch pinch, a fitView: the viewport is one layer while it moves (shell/movingHint.ts)
}

export function onMoveEnd(_e: unknown, viewport: Viewport): void {
  if (isGestureActive()) return;
  useApp.getState().setInteracting(false);
  viewportMoveEnded();
  canvasStore.getState().setViewport(viewport);
}

export function onNodeDragStart(_e: unknown, node: Node): void {
  canvasStore.getState().snapshot(); // one undo step per drag
  useApp.getState().setInteracting(true);
  dragStart = { id: node.id, x: node.position.x, y: node.position.y };
}

export function onNodeDragStop(e: unknown, node: Node): void {
  useApp.getState().setInteracting(false);
  canvasStore.getState().commitDrag(); // C3: the drag's end is the content change (a no-op when React Flow already released it)
  // 2026-09-17: a card released over the timeline strip under the canvas DROPS there (the strip's own event; the plugin listens) and stays where it was
  const me = e as { clientX?: number; clientY?: number };
  if (typeof me.clientX !== "number" || typeof me.clientY !== "number") return;
  const start = dragStart;
  dragStart = null;
  if (!start || start.id !== node.id) return;
  const x = me.clientX;
  const y = me.clientY;
  const ids = node.selected ? [...canvasIndex.current().selectedIds] : [node.id];
  const restore = () => canvasStore.getState().mutate((d) => ({ edges: d.edges, nodes: d.nodes.map((n) => (n.id === node.id ? { ...n, position: { x: start.x, y: start.y } } : n)) }), { snapshot: false });
  // 2026-09-18: the lanes' BOX decides (the dragged card itself sits under the pointer, so elementFromPoint never saw the lanes)
  const lanes = document.querySelector<HTMLElement>(".canvas-tl-open .tl-lanes");
  const r = lanes?.getBoundingClientRect();
  if (lanes && r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
    restore();
    (lanes.closest(".canvas-tl-open") ?? lanes).dispatchEvent(new CustomEvent("bcv:card-drop", { detail: { nodeIds: ids, x, y }, bubbles: true }));
    return;
  }
  // a card dropped ON a sequence card joins that sequence (duck-typed on data.sequenceId; the plugin's command by name). The hit test
  // reads the STORE's declared boxes (cardAt), never the DOM: with culling a card's element exists only while it is in view
  const flowPoint = hasCommand("seq.addTo") ? getRf()?.screenToFlowPosition({ x, y }) : undefined;
  if (flowPoint) {
    const target = cardAt(canvasIndex.current().nodes, flowPoint, new Set(ids));
    if (target && typeof (target.data as { sequenceId?: unknown }).sequenceId === "string") {
      restore();
      void run("seq.addTo", { nodeIds: ids, sequenceNodeId: target.id });
    }
  }
}

export function onSelectionDragStart(): void {
  canvasStore.getState().snapshot();
  useApp.getState().setInteracting(true);
}

export function onSelectionDragStop(): void {
  useApp.getState().setInteracting(false);
  canvasStore.getState().commitDrag();
}

/**
 * A rubber-band selection ended. React Flow turns its dashed group box on for ANY
 * boxed selection right after this callback returns, so the correction runs in a
 * microtask: the box stays only around more than one card (before the next paint).
 */
export function onSelectionEnd(): void {
  queueMicrotask(correctSelectionBox);
}

/* ------------------------------------------------------------------ OS file drops */

/** OS file drops → a canvas JSON loads as a new canvas; media files land as cards at the drop point. */
export function onOsFileDrop(files: DroppedFile[], client: { x: number; y: number }): void {
  const rf = getRf();
  if (!rf) return;
  // 2026-09-18: a canvas JSON file dropped on the canvas loads as a new canvas; media files land as cards
  const jsons = files.filter((f) => looksLikeCanvasJson(f.name));
  for (const f of jsons) {
    void (async () => {
      try {
        const text = f.ephemeral || !isTauri ? await (await fetch(f.path)).text() : await (await import("@tauri-apps/plugin-fs")).readTextFile(f.path);
        const r = await dispatch("workspace.importCanvasJson", { json: text });
        if (!r.ok) useApp.getState().toast(`⚠ ${r.error.message}`);
      } catch (e) {
        useApp.getState().toast(`⚠ Could not read ${f.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    })();
  }
  const media = files.filter((f) => !looksLikeCanvasJson(f.name));
  if (media.length > 0) void dispatch("canvas.ingestFiles", { files: media, origin: rf.screenToFlowPosition(client) });
}
