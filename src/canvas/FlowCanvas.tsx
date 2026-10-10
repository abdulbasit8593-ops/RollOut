/**
 * The canvas itself: the binding between React Flow and our stores.
 *  - nodes / edges come from canvasStore; nodeTypes from the node-type registry
 *  - every other prop is STABLE (rebuild step C1, data plane R1): the module
 *    constants and module handlers of flowProps.ts / flowHandlers.ts, plus the
 *    one tool-props object memoised on [tool, spaceHeld]. No inline arrow,
 *    object or array literal reaches <ReactFlow> (tests/flowCanvas.props.test.ts)
 *  - the right-click menus are canvasMenus.ts; OS file drops dispatch
 *    canvas.ingestFiles / workspace.importCanvasJson (every user action is a command)
 *  - the renderer (rebuild step R): React Flow mounts only the cards in view
 *    (`onlyRenderVisibleElements`, RF_STATIC), each one the node shell with
 *    a declared box and declared `handles` (createNode.ts), so an edge draws
 *    on the first frame whether its cards are mounted or culled and nothing
 *    here measures, re-measures or remaps anything. The level of detail is a
 *    class on the React Flow root (shell/lod.ts), never a React context.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useStoreApi, ReactFlow } from "@xyflow/react";
import { useApp } from "../state/appStore";
import { useCanvasGestures } from "./useGestures";
import { ZoomToolOverlay } from "./ZoomToolOverlay";
import { TextToolOverlay } from "./TextToolOverlay";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { listenForOsFileDrops } from "../platform/platform";
import { nodeTypesTable, subscribeNodeComponents } from "./nodeComponents";
import { EmptyHint } from "./EmptyHint";
import { clearRf, getRf } from "./rfInstance";
import { NO_EDGES, RF_STATIC, textToolActive, toolProps, zoomToolActive } from "./flowProps";
import { bindFlowStore, installPreSelection, installSelectionBoxRule, onOsFileDrop } from "./flowHandlers";
import { canvasIndex } from "../state/canvasIndex";
import { useCanvasKey } from "../state/useCanvasIndex";
import { CanvasBackground } from "./CanvasBackground";
import { PromptAppendModal } from "./PromptAppendModal";
import { armCanvasRoot, useCanvasLod } from "./shell/lod";

/** the handlers keep module state, so only one canvas may be mounted at a time */
let mountedCanvases = 0;

export function FlowCanvas() {
  // THE React Flow binding: the only whole-array selectors in the app (tests/canvasSelectors.gate.test.ts)
  const nodes = useCanvas((s) => s.nodes);
  const edges = useCanvas((s) => s.edges);
  // below the LOD threshold the canvas is its colour tiles: React Flow gets no arrows (a flip re-renders FlowCanvas, never a card)
  const lowLod = useCanvasLod() === "low";
  const shownEdges = lowLod ? NO_EDGES : edges;

  const tool = useApp((s) => s.tool);
  const spaceHeld = useApp((s) => s.spaceHeld);
  const rf = useMemo(() => toolProps(tool, spaceHeld), [tool, spaceHeld]);
  const zoomActive = zoomToolActive(tool, spaceHeld); // Figma's Z tool: the overlay takes the pointer
  const textActive = textToolActive(tool, spaceHeld); // the T tool: a click places a text label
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

  // culling keeps most cards out of the DOM: the root carries how many the canvas holds (read-only, for the perf bench's "mounted")
  const nodeCount = useCanvasKey("nodeCount");
  useEffect(() => {
    const write = () => rfStore.getState().domNode?.setAttribute("data-node-count", String(nodeCount));
    write();
    const raf = requestAnimationFrame(write); // React Flow sets its domNode during its own mount
    return () => cancelAnimationFrame(raf);
  }, [nodeCount, rfStore]);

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
    <>
      <ReactFlow nodes={nodes} edges={shownEdges} nodeTypes={nodeTypes} {...RF_STATIC} {...rf}>
        <CanvasBackground />
        {/* 2026-09-17: no minimap — the user does not want one for now (the manifests' minimapColor stays for a later one);
            the zoom pill + cursor tools are the app shell's canvas chrome (ZoomControls in .canvas-stage-main) */}
        {zoomActive && <ZoomToolOverlay />}
        {textActive && <TextToolOverlay />}
      </ReactFlow>
      <PromptAppendModal />
      <EmptyHint />
    </>
  );
}
