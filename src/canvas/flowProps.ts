/**
 * The props React Flow gets, all stable (rebuild step C1, data plane R1).
 * `<ReactFlow>` receives nodes / edges / nodeTypes, the spread RF_STATIC (module
 * constants and the module handlers of flowHandlers.ts) and the one tool-props
 * object FlowCanvas memoises on [tool, spaceHeld]. Nothing here is created per
 * render, so a store write never hands React Flow a changed prop
 * (tests/flowCanvas.props.test.ts greps the element).
 */
import { SelectionMode, type Edge, type Node, type ReactFlowProps } from "@xyflow/react";
import { FlowEdge } from "./edges/FlowEdge";
import { MAX_ZOOM, MIN_ZOOM } from "./gestures";
import * as H from "./flowHandlers";

/** middle and right buttons pan while the left one box-selects */
export const PAN_BUTTONS: number[] = [1, 2];
export const SNAP_GRID: [number, number] = [16, 16];
export const DEFAULT_EDGE_OPTIONS = { type: "flow" } as const;
export const PRO_OPTIONS = { hideAttribution: false } as const;
export const EDGE_TYPES = { flow: FlowEdge } as const;
/** the arrows React Flow gets at the low level of detail: none (a zoomed-out canvas is its colour tiles; every mounted arrow
 *  cost a component, a store selector per viewport frame and an SVG repaint per pan frame) */
export const NO_EDGES: Edge[] = [];

/** every behaviour flag and every handler; spread once: <ReactFlow {...RF_STATIC} … /> */
export const RF_STATIC: Readonly<Partial<ReactFlowProps<Node, Edge>>> = Object.freeze({
  edgeTypes: EDGE_TYPES,
  defaultEdgeOptions: DEFAULT_EDGE_OPTIONS,
  selectionMode: SelectionMode.Partial,
  snapToGrid: true,
  snapGrid: SNAP_GRID,
  // keyboard: every key is the app's (the key router, src/shortcuts/router.ts). Delete goes through the canvas surface (a clean
  // undo history); Space has ONE owner (the canvas surface's pointer-routed hold sets spaceHeld, which toolProps turns into panOnDrag)
  disableKeyboardA11y: true,
  deleteKeyCode: null,
  panActivationKeyCode: null,
  multiSelectionKeyCode: "Shift",
  // React Flow's own default makes Shift ALSO its rubber-band key: a Shift press anywhere — on a card too — starts a box,
  // and the box's first pointer move (0 px allowed while the key is down) clears the selection and keeps only what the
  // tiny box touches. A hand never clicks without moving a pixel, so Shift + click "randomly" dropped the selection
  // (scripts/perf/shift-probe.mjs: 2 px of movement). The box is the left drag on the empty pane (selectionOnDrag).
  selectionKeyCode: null,
  // a card never takes focus: a focused card's `:focus { outline: none }` hid the selection ring
  nodesFocusable: false,
  // the renderer (rebuild step R): only the cards and arrows in view are mounted. Every card has a declared box and
  // declared handles (createNode.ts), so a culled card still anchors its edges, box selection and fitView read the
  // stored geometry, and a card that was never measured (an I20 placeholder, a legacy frame) is rendered once by
  // React Flow itself (its forceInitialRender) before it is culled
  onlyRenderVisibleElements: true,
  // 2026-09-16: wheels and pinches are the gesture engine's (useCanvasGestures — scroll pans, Ctrl + wheel / pinch zooms,
  // the mouse mode's wheel zooms, all smoothed by the clock); React Flow keeps only touch-screen pinches (d3's touch path).
  // Double-click zoom stays off: node double-click opens the Inspector.
  panOnScroll: false,
  zoomOnScroll: false,
  zoomOnPinch: true,
  zoomOnDoubleClick: false,
  minZoom: MIN_ZOOM,
  maxZoom: MAX_ZOOM,
  proOptions: PRO_OPTIONS,
  isValidConnection: H.isValidConnection,
  onNodesChange: H.onNodesChange,
  onEdgesChange: H.onEdgesChange,
  onConnect: H.onConnect,
  onConnectStart: H.onConnectStart,
  onConnectEnd: H.onConnectEnd,
  onInit: H.onInit,
  onNodeClick: H.onNodeClick,
  onNodeDoubleClick: H.onNodeDoubleClick,
  onNodeContextMenu: H.onNodeContextMenu,
  onSelectionContextMenu: H.onSelectionContextMenu,
  onEdgeContextMenu: H.onEdgeContextMenu,
  onPaneContextMenu: H.onPaneContextMenu,
  onMoveStart: H.onMoveStart,
  onMoveEnd: H.onMoveEnd,
  onNodeDragStart: H.onNodeDragStart,
  onNodeDragStop: H.onNodeDragStop,
  onSelectionDragStart: H.onSelectionDragStart,
  onSelectionDragStop: H.onSelectionDragStop,
  onSelectionEnd: H.onSelectionEnd,
  // the wrapper's own double-click: on the empty pane it places a text label (zoomOnDoubleClick stays off)
  onDoubleClick: H.onPaneDoubleClick,
});

export type ToolProps = Pick<ReactFlowProps<Node, Edge>, "className" | "panOnDrag" | "selectionOnDrag" | "nodesDraggable">;

/**
 * What the active tool changes. The hand tool (or a held Space) pans with the left
 * button; otherwise the left button box-selects and middle / right buttons pan.
 * The zoom tool's overlay takes the left button (Figma's Z); so does the text
 * tool's (T: a click places a text label).
 */
export function toolProps(tool: string, spaceHeld: boolean): ToolProps {
  const handActive = tool === "hand" || spaceHeld;
  const zoomActive = tool === "zoom" && !spaceHeld;
  const textActive = tool === "text" && !spaceHeld;
  return {
    className: handActive ? "tool-hand" : zoomActive ? "tool-zoom" : textActive ? "tool-text" : "",
    panOnDrag: handActive ? true : PAN_BUTTONS,
    selectionOnDrag: !handActive && !zoomActive && !textActive,
    nodesDraggable: !handActive && !zoomActive && !textActive,
  };
}

/** the zoom tool's overlay shows (the same rule toolProps uses) */
export function zoomToolActive(tool: string, spaceHeld: boolean): boolean {
  return tool === "zoom" && !spaceHeld;
}

/** the text tool's overlay shows: a click places a text label (a held Space pans instead) */
export function textToolActive(tool: string, spaceHeld: boolean): boolean {
  return tool === "text" && !spaceHeld;
}
