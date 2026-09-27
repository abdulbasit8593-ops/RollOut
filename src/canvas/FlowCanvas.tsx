/**
 * The canvas itself: the binding between React Flow and our stores.
 *  - nodes / edges come from canvasStore; nodeTypes from the node-type registry
 *  - every other prop is STABLE (rebuild step C1, data plane R1): the module
 *    constants and module handlers of flowProps.ts / flowHandlers.ts, plus the
 *    one tool-props object memoised on [tool, spaceHeld]. No inline arrow,
 *    object or array literal reaches <ReactFlow> (tests/flowCanvas.props.test.ts)
 *  - the right-click menus are canvasMenus.ts; OS file drops dispatch
 *    canvas.ingestFiles / workspace.importCanvasJson (every user action is a command)
 */
import { useRef, useEffect, useMemo, useSyncExternalStore } from "react";
import { useStoreApi, ReactFlow, useUpdateNodeInternals } from "@xyflow/react";
import { useApp } from "../state/appStore";
import { useCanvasGestures } from "./useGestures";
import { ZoomToolOverlay } from "./ZoomToolOverlay";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { listenForOsFileDrops } from "../platform/platform";
import { nodeTypesTable, subscribeNodeComponents } from "./nodeComponents";
import { LodProvider } from "./LodContext";
import { EmptyHint } from "./EmptyHint";
import { clearRf, getRf } from "./rfInstance";
import { RF_STATIC, toolProps, zoomToolActive } from "./flowProps";
import { bindFlowStore, installPreSelection, installSelectionBoxRule, onOsFileDrop } from "./flowHandlers";
import { canvasIndex, KEY_SEP } from "../state/canvasIndex";
import { useCanvasKey, useMeasuredCount } from "../state/useCanvasIndex";
import { CanvasBackground } from "./CanvasBackground";
import { ZoomControls } from "./ZoomControls";
import { PromptAppendModal } from "./PromptAppendModal";
import { armCanvasRoot } from "./shell/lod";

/** the handlers keep module state, so only one canvas may be mounted at a time */
let mountedCanvases = 0;

export function FlowCanvas() {
  // THE React Flow binding: the only whole-array selectors in the app (tests/canvasSelectors.gate.test.ts)
  const nodes = useCanvas((s) => s.nodes);
  const edges = useCanvas((s) => s.edges);

  const tool = useApp((s) => s.tool);
  const spaceHeld = useApp((s) => s.spaceHeld);
  const rf = useMemo(() => toolProps(tool, spaceHeld), [tool, spaceHeld]);
  const zoomActive = zoomToolActive(tool, spaceHeld); // Figma's Z tool: the overlay takes the pointer
  const rfStore = useStoreApi();
  useCanvasGestures(rfStore); // 2026-09-16: every wheel / pinch over the canvas (scroll pans, Ctrl + wheel and pinch zoom, smoothed)

  useEffect(() => {
    mountedCanvases++;
    if (import.meta.env.DEV && mountedCanvases > 1) console.warn("[FlowCanvas] a second canvas is mounted: the React Flow handlers keep module state and assume one");
    const unbind = bindFlowStore(rfStore);
    const unBox = installSelectionBoxRule(); // the dashed group box only around more than one card, re-asserted on every selection change
    const unPre = installPreSelection(); // Shift-click toggling reads the selection from BEFORE the click
    const unRoot = armCanvasRoot(() => rfStore.getState().domNode); // the node shell's lod-low / connecting classes on the React Flow root (no React render)
    return () => {
      mountedCanvases--;
      unRoot();
      unBox();
      unbind();
      unPre();
    };
  }, [rfStore]);

  // RF v12 drops edges created in the same tick as their nodes and never
  // retries — so whenever a node finishes measuring, remap the edges array
  // to force revalidation. This is what "arrows only after Rearrange" was.
  const measuredCount = useMeasuredCount(); // the graph index counts measured cards: no O(N) filter per store write
  useEffect(() => {
    if (measuredCount > 0) canvasStore.getState().refreshEdges();
  }, [measuredCount]);
  // 2026-09-17: the ONE rule for arrows — every node that APPEARS gets its handles re-measured by React Flow
  // (updateNodeInternals) on the next frames and the edges are remapped after it, so an edge created in the
  // same tick as its card (an Audio card, a sequence card, a transcriber) is never dropped for a missing handle
  const updateNodeInternals = useUpdateNodeInternals();
  const idsKey = useCanvasKey("idsKey"); // the graph index's key: no O(N) join per store write
  const knownIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    const ids = idsKey ? idsKey.split(KEY_SEP) : [];
    const fresh = ids.filter((id) => !knownIds.current.has(id));
    knownIds.current = new Set(ids);
    if (fresh.length === 0) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      updateNodeInternals(fresh);
      raf2 = requestAnimationFrame(() => {
        updateNodeInternals(fresh);
        canvasStore.getState().refreshEdges();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [idsKey, updateNodeInternals]);
  const canvasId = useCanvas((s) => s.id);
  const pendingFocus = useApp((s) => s.pendingFocus);
  useEffect(() => {
    if (!pendingFocus) return;
    const idx = canvasIndex.current();
    const n =
      pendingFocus.key === "id"
        ? idx.nodeById.get(pendingFocus.value)
        : idx.nodes.find((x) => (x.data as Record<string, unknown>)[pendingFocus.key] === pendingFocus.value);
    if (!n) {
      // lineId/markId stamps live on another canvas — wait for the switch. A node ID
      // miss on the open canvas can only mean the card is gone: clear + say so (review S4).
      if (pendingFocus.key === "id") {
        useApp.getState().setPendingFocus(null);
        useApp.getState().toast("That card is no longer on this canvas");
      }
      return;
    }
    useApp.getState().setPendingFocus(null);
    requestAnimationFrame(() => void getRf()?.fitView({ nodes: [{ id: n.id }], duration: 420, maxZoom: 1, padding: 0.4 }));
    canvasStore.getState().mutate(
      (d) => ({ nodes: d.nodes.map((x) => ({ ...x, selected: x.id === n.id })), edges: d.edges }),
      { snapshot: false },
    );
  }, [pendingFocus, canvasId]);

  // Phase 6/7: the type → component table is generated from the registered manifests and the host-side
  // component registry; a plugin registering a node type after mount updates it (useSyncExternalStore)
  const nodeTypes = useSyncExternalStore(subscribeNodeComponents, nodeTypesTable, nodeTypesTable);

  // The project gate unmounts this component: forget the React Flow instance (C3).
  useEffect(() => () => clearRf(), []);

  // OS file drops -> asset nodes at the drop point (a canvas JSON loads as a new canvas).
  useEffect(() => listenForOsFileDrops(onOsFileDrop), []);

  return (
    <LodProvider>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} {...RF_STATIC} {...rf}>
        <CanvasBackground />
        {/* 2026-09-17: no minimap — the user does not want one for now (the manifests' minimapColor stays for a later one) */}
        <ZoomControls />
        {zoomActive && <ZoomToolOverlay />}
      </ReactFlow>
      <PromptAppendModal />
      <EmptyHint />
    </LodProvider>
  );
}
