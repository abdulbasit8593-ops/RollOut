/**
 * The canvas itself. This component wires React Flow to our stores:
 *  - nodes/edges + change handlers come from canvasStore
 *  - the active tool decides whether left-drag pans or box-selects
 *  - OS file drops land here and go to controller.ingestFiles
 */
import { useState, useRef, useEffect, useMemo } from "react";
import { useStoreApi, SelectionMode, Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type ReactFlowInstance, } from "@xyflow/react";
import { useApp } from "../state/appStore";
import { appendedPrompt, planDuration, planModel, planQuantity } from "../gen/batchOps";
import { generateImages, generateVideos } from "../gen/genFeature";
import { ASPECTS, clampDuration } from "../gen/models";
import { assignFrame } from "../panels/LeftPanel";
import { log } from "../terminal/terminalStore";
import { TextNode } from "./nodes/TextNode";
import { useViewport } from "@xyflow/react";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { ingestFiles } from "../state/controller";
import { listenForOsFileDrops } from "../platform/platform";
import type { AssetNodeData, GenImageData, GenVideoData } from "../types";
import { AssetNode } from "./nodes/AssetNode";
import { ImageGenNode } from "./nodes/ImageGenNode";
import { VideoGenNode } from "./nodes/VideoGenNode";
import { GenImageNode } from "./nodes/GenImageNode";
import { GenVideoNode } from "./nodes/GenVideoNode";
import { FlowEdge } from "./edges/FlowEdge";
import { isValidConnection as edgeRuleValid } from "./edgeRules";
import { deleteUnpicked, expandStackFor, rearrange, recollapseBatch } from "../gen/genFeature";
import { isDisplayable } from "../preview/displayable";
import { spawnFrameGens, spawnIngredientGens } from "./spawnGens";
import { sendToLibrary } from "../library/canvasBridge";
import { LodProvider } from "./LodContext";
import { EmptyHint } from "./EmptyHint";
import { getRf, setRf } from "./rfInstance";

function isValidConnection(conn: Edge | Connection): boolean {
  return edgeRuleValid(conn, canvasStore.getState().nodes);
}

function minimapColor(n: Node): string {
  if (n.type === "asset") return (n.data as AssetNodeData).avgColor ?? "#4a4a55";
  if (n.type === "genImage") return (n.data as GenImageData).avgColor ?? "#4a4a55";
  if (n.type === "genVideo") return (n.data as GenVideoData).avgColor ?? "#4a4a55";
  return n.type === "imageGen" ? "#a78bfa" : "#2dd4bf";
}


/** The batch section shared by node right-click and selection-box right-click. */
function batchItems(selNodes: Node[]): import("../state/appStore").CtxMenuItem[] {
  const items: import("../state/appStore").CtxMenuItem[] = [];
  const genSel = selNodes.filter((n) => n.type === "imageGen" || n.type === "videoGen");
  if (genSel.length === 0) return items;
  const ids = selNodes.map((n) => n.id);
  const fresh = () => canvasStore.getState().nodes.filter((n) => ids.includes(n.id));
  const store = () => canvasStore.getState();

  const qtyIds = planQuantity(selNodes);
  items.push({
    label: `Set quantity (${qtyIds.length})`,
    children: ([1, 2, 3, 4] as const).map((q) => ({
      label: `×${q}`,
      run: () => {
        for (const id of qtyIds) store().updateNodeData(id, { batch: q });
        log("batch", `quantity ×${q} on ${qtyIds.length} generator(s)`);
      },
    })),
  });
  if (selNodes.some((n) => n.type === "videoGen")) {
    items.push({
      label: "Set duration",
      children: [4, 6, 8, 10].map((sec) => ({
        label: `${sec}s`,
        run: () => {
          const plan = planDuration(fresh(), sec);
          for (const id of plan.apply) store().updateNodeData(id, { durationSec: sec });
          log("batch", `duration ${sec}s on ${plan.apply.length} video gen(s)${plan.skipped ? ` · ${plan.skipped} skipped (model limit)` : ""}`);
        },
      })),
    });
    items.push({
      label: "Set video model",
      children: (
        [
          ["veo-3-1", "Veo 3.1"],
          ["omni-flash", "Omni Flash"],
        ] as const
      ).map(([vm, label]) => ({
        label,
        run: () => {
          const vids = planModel(fresh(), "videoGen");
          for (const id of vids) {
            const cur = canvasStore.getState().nodes.find((n) => n.id === id)?.data as { durationSec?: number };
            store().updateNodeData(id, { videoModel: vm, durationSec: clampDuration(vm, cur?.durationSec ?? 8) });
          }
          log("batch", `video model ${label} on ${vids.length} gen(s)`);
        },
      })),
    });
  }
  if (selNodes.some((n) => n.type === "imageGen")) {
    items.push({
      label: "Set image model",
      children: (
        [
          ["nano-banana-2", "Nano Banana 2"],
          ["nano-banana-pro", "Nano Banana Pro"],
        ] as const
      ).map(([mid, label]) => ({
        label,
        run: () => {
          const imgs = planModel(fresh(), "imageGen");
          for (const id of imgs) store().updateNodeData(id, { model: mid });
          log("batch", `image model ${label} on ${imgs.length} gen(s)`);
        },
      })),
    });
  }
  if (selNodes.some((n) => n.type === "imageGen")) {
    items.push({
      label: "Set aspect ratio",
      children: ASPECTS.map((a) => ({
        label: a,
        run: () => {
          const imgs = planModel(fresh(), "imageGen");
          for (const id of imgs) store().updateNodeData(id, { aspect: a });
          log("batch", `aspect ${a} on ${imgs.length} image gen(s)`);
        },
      })),
    });
  }
  items.push({
    label: "Append to prompts…",
    run: () => useApp.getState().setPromptAppend({ ids: genSel.map((g) => g.id) }),
  });
  if (selNodes.some((n) => n.type === "videoGen")) {
    const images = canvasStore
      .getState()
      .nodes.filter(
        (n) =>
          ((n.type === "genImage" && (n.data as { status?: string }).status === "ready") ||
            (n.type === "asset" && (n.data as { kind?: string }).kind === "image")) &&
          !(n.data as { frameClone?: boolean }).frameClone,
      )
      .sort((a, b) => Number(!!(b.data as { liked?: boolean }).liked) - Number(!!(a.data as { liked?: boolean }).liked))
      .slice(0, 10);
    for (const [slot, label] of [["first", "Set start frame"], ["last", "Set end frame"]] as const) {
      items.push({
        label,
        children: images.length
          ? images.map((img) => ({
              label: ((img.data as { name?: string }).name ?? "image").slice(0, 32),
              run: () => assignFrame(img.id, slot),
            }))
          : [{ label: "No images on this canvas yet", run: () => {} }],
      });
    }
  }
  const pubImgs = selNodes.filter(
    (n) => n.type === "genImage" || (n.type === "asset" && (n.data as { kind?: string }).kind === "image"),
  );
  if (pubImgs.length > 0) {
    items.push({
      label: `Make available globally (${pubImgs.length} image${pubImgs.length === 1 ? "" : "s"})`,
      run: () => {
        void Promise.all([import("../gallery/galleryStore"), import("../projects/projectsStore")]).then(
          ([{ useGallery }, { useProjects }]) => {
            const proj = useProjects.getState();
            const project = proj.activeId ? proj.projects[proj.activeId] : undefined;
            if (!project) return;
            for (const n of pubImgs) {
              const d = n.data as { name?: string; blobKey?: string; posterKey?: string; width?: number; height?: number };
              useGallery.getState().publish({
                name: d.name ?? "image",
                projectId: project.id,
                projectName: project.name,
                blobKey: d.blobKey,
                posterKey: d.posterKey,
                width: d.width,
                height: d.height,
              });
            }
            log("gallery", `published ${pubImgs.length} image(s) from the selection`);
          },
        );
      },
    });
  }
  items.push({
    label: `Run all (${genSel.length})`,
    run: () => {
      for (const g of genSel) {
        if (g.type === "imageGen") void generateImages(g.id);
        else void generateVideos(g.id);
      }
      log("batch", `ran ${genSel.length} generator(s)`);
    },
  });
  return items;
}


/** The "Append to prompts…" modal: one textarea, applied to every selected
 *  generator with a clean single-space join. */
function PromptAppendModal() {
  const target = useApp((s) => s.promptAppend);
  const [text, setText] = useState("");
  if (!target) return null;
  const close = () => {
    useApp.getState().setPromptAppend(null);
    setText("");
  };
  const apply = () => {
    const add = text.trim();
    if (add) {
      canvasStore.getState().snapshot();
      for (const id of target.ids) {
        const cur = (canvasStore.getState().nodes.find((n) => n.id === id)?.data as { prompt?: string })?.prompt ?? "";
        canvasStore.getState().updateNodeData(id, { prompt: appendedPrompt(cur, add) });
      }
      log("batch", `appended to ${target.ids.length} prompt(s)`);
    }
    close();
  };
  return (
    <div className="prp-overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="prp-box append-box">
        <div className="prp-head">
          <span className="panel-title">Append to {target.ids.length} prompt{target.ids.length === 1 ? "" : "s"}</span>
        </div>
        <textarea
          className="meta-input mp-text"
          autoFocus
          placeholder="Text to add to the end of every selected prompt…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) apply();
            if (e.key === "Escape") close();
          }}
        />
        <div className="se-foot">
          <span className="lib-note">Ctrl+Enter applies · Esc cancels</span>
          <button className="panel-btn accent" onClick={apply}>Append</button>
        </div>
      </div>
    </div>
  );
}

function ZoomBadge() {
  const { zoom } = useViewport();
  return <div className="zoom-badge">{Math.round(zoom * 100)}%</div>;
}

export function FlowCanvas() {
  const nodes = useCanvas((s) => s.nodes);
  const edges = useCanvas((s) => s.edges);
  const onNodesChange = useCanvas((s) => s.onNodesChange);
  const onEdgesChange = useCanvas((s) => s.onEdgesChange);
  const onConnect = useCanvas((s) => s.onConnect);

  const tool = useApp((s) => s.tool);
  const spaceHeld = useApp((s) => s.spaceHeld);
  const setInteracting = useApp((s) => s.setInteracting);
  const rightOpen = useApp((s) => s.rightOpen);
  const leftOpen = useApp((s) => s.leftOpen);
  const handActive = tool === "hand" || spaceHeld;
  const connectFrom = useRef<string | null>(null);
  const rfStore = useStoreApi();
  const selIdsJoined = useCanvas((s) => s.nodes.filter((n) => n.selected).map((n) => n.id).join(","));
  // RF v12 drops edges created in the same tick as their nodes and never
  // retries — so whenever a node finishes measuring, remap the edges array
  // to force revalidation. This is what "arrows only after Rearrange" was.
  const measuredCount = useCanvas((s) => s.nodes.filter((n) => n.measured).length);
  useEffect(() => {
    if (measuredCount > 0) canvasStore.getState().refreshEdges();
  }, [measuredCount]);
  useEffect(() => {
    // React Flow clears its selection box on node clicks; re-assert it on
    // EVERY selection change (ids, not just count — removals included)
    const count = selIdsJoined ? selIdsJoined.split(",").length : 0;
    rfStore.setState({ nodesSelectionActive: count > 1 });
  }, [selIdsJoined, rfStore]);
  const canvasId = useCanvas((s) => s.id);
  const pendingFocus = useApp((s) => s.pendingFocus);
  useEffect(() => {
    if (!pendingFocus) return;
    const n = canvasStore.getState().nodes.find(
      (x) => (x.data as Record<string, unknown>)[pendingFocus.key] === pendingFocus.value,
    );
    if (!n) return; // still on the wrong canvas — wait for the switch
    useApp.getState().setPendingFocus(null);
    requestAnimationFrame(() => void getRf()?.fitView({ nodes: [{ id: n.id }], duration: 420, maxZoom: 1, padding: 0.4 }));
    canvasStore.getState().mutate(
      (d) => ({ nodes: d.nodes.map((x) => ({ ...x, selected: x.id === n.id })), edges: d.edges }),
      { snapshot: false },
    );
  }, [pendingFocus, canvasId]);
  // Shift-click toggling: snapshot the selection BEFORE the click lands so
  // we can decide add-vs-remove ourselves, whatever React Flow did.
  const preSel = useRef<Set<string>>(new Set());
  useEffect(() => {
    const onDown = () => {
      preSel.current = new Set(canvasStore.getState().nodes.filter((n) => n.selected).map((n) => n.id));
    };
    window.addEventListener("pointerdown", onDown, true);
    return () => window.removeEventListener("pointerdown", onDown, true);
  }, []);

  const nodeTypes = useMemo(
    () => ({
      imageGen: ImageGenNode,
      videoGen: VideoGenNode,
      asset: AssetNode,
      genImage: GenImageNode,
      genVideo: GenVideoNode,
      text: TextNode,
    }),
    [],
  );
  const edgeTypes = useMemo(() => ({ flow: FlowEdge }), []);

  // One click = metadata panel; double click = preview panel; piles expand;
  // greyed (dimmed) cards re-pile. Handled here so every card type agrees.
  const onNodeClick = (_e: React.MouseEvent, node: Node) => {
    if (_e.shiftKey) {
      const was = preSel.current.has(node.id);
      canvasStore.getState().mutate(
        (d) => ({ nodes: d.nodes.map((n) => (n.id === node.id ? { ...n, selected: !was } : n)), edges: d.edges }),
        { snapshot: false },
      );
      return;
    }
    const d = node.data as { stacked?: boolean; dimmed?: boolean; genId?: string; batchId?: string };
    if (d.stacked) return expandStackFor(node.id);
    if (d.dimmed && (node.type === "genImage" || node.type === "genVideo")) {
      return recollapseBatch(d.genId!, d.batchId!);
    }
    // single click selects only — the inspector opens on double-click
  };
  const onNodeDoubleClick = (_e: React.MouseEvent, node: Node) => {
    if (!isDisplayable(node)) return;
    void import("./openMediaEditor").then(({ openMediaEditor }) => openMediaEditor(node));
  };

  // Right-click menu: pile actions when relevant, Rearrange always. With a
  // multi-selection, Rearrange covers the whole selection's section.
  const onNodeContextMenu = (e: React.MouseEvent, node: Node) => {
    e.preventDefault();
    const d = node.data as { stacked?: boolean; dimmed?: boolean };
    const items: import("../state/appStore").CtxMenuItem[] = [];
    if (d.stacked) {
      items.push({ label: "Expand pile", run: () => expandStackFor(node.id) });
      if ((node.type === "genImage" || node.type === "genVideo") && d.dimmed) {
        const g = node.data as GenImageData;
        items.push({ label: "Delete unselected", danger: true, run: () => deleteUnpicked(g.genId, g.batchId) });
      }
    }
    const isReadyVideo =
      (node.type === "genVideo" && (node.data as GenVideoData).status === "ready") ||
      (node.type === "asset" &&
        (node.data as AssetNodeData).kind === "video" &&
        (node.data as AssetNodeData).status === "ready");
    if (isReadyVideo) {
      items.push({ label: "Send to Library", run: () => void sendToLibrary(node.id) });
    }
    const selIds = canvasStore
      .getState()
      .nodes.filter((n) => n.selected)
      .map((n) => n.id);
    const scope = selIds.length > 0 ? Array.from(new Set([...selIds, node.id])) : [node.id];

    // ---- batch operations: ≥2 selected nodes incl. the clicked one ----
    const selNodes = canvasStore.getState().nodes.filter((n) => scope.includes(n.id));
    const genSel = selNodes.filter((n) => n.type === "imageGen" || n.type === "videoGen");
    if (genSel.length >= 1) items.push(...batchItems(node.selected ? selNodes : [node]));
    {
      const imgs = selNodes.filter((n) => n.type === "asset" && (n.data as { kind?: string }).kind === "image").map((n) => n.id);
      if (imgs.length === 1) {
        items.push(
          { label: "→ Video gen · START frame", run: () => spawnFrameGens(imgs, "first") },
          { label: "→ Video gen · END frame", run: () => spawnFrameGens(imgs, "last") },
          { label: "→ Video gen · ingredient", run: () => spawnIngredientGens(imgs, "videoGen", "one") },
          { label: "→ Image gen · ingredient", run: () => spawnIngredientGens(imgs, "imageGen", "one") },
        );
      } else if (imgs.length > 1) {
        items.push(
          { label: `Each of ${imgs.length} → video gen (START)`, run: () => spawnFrameGens(imgs, "first") },
          { label: `Each of ${imgs.length} → video gen (END)`, run: () => spawnFrameGens(imgs, "last") },
          { label: "Each → video gen (ingredient)", run: () => spawnIngredientGens(imgs, "videoGen", "each") },
          { label: `All → ONE video gen (ingredients)`, run: () => spawnIngredientGens(imgs, "videoGen", "one") },
          { label: `All → ONE image gen (ingredients)`, run: () => spawnIngredientGens(imgs, "imageGen", "one") },
        );
      }
    }
    items.push({
      label: scope.length > 1 ? `Delete ${scope.length} node(s)` : "Delete",
      danger: true,
      run: () => {
        const cs = canvasStore.getState();
        cs.mutate(
          (d) => ({ nodes: d.nodes.map((n) => ({ ...n, selected: scope.includes(n.id) })), edges: d.edges }),
          { snapshot: false },
        );
        cs.deleteSelected();
      },
    });
    items.push({
      label: selIds.length > 1 ? "Rearrange selection" : "Rearrange",
      run: () => rearrange(scope),
    });
    useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };

  // OS file drops -> asset nodes at the drop point.
  useEffect(() => {
    return listenForOsFileDrops((files, client) => {
      const rf = getRf();
      if (!rf) return;
      ingestFiles(files, rf.screenToFlowPosition(client));
    });
  }, []);

  return (
    <LodProvider>
      <ReactFlow
        className={`${handActive ? "tool-hand" : ""} ${rightOpen ? "rf-right-open" : ""} ${leftOpen ? "rf-left-open" : ""}`}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={{ type: "flow" }}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onNodeContextMenu={onNodeContextMenu}
        selectionMode={SelectionMode.Partial}
        onSelectionContextMenu={(e, selNodes) => {
          e.preventDefault();
          const items = [
            ...batchItems(selNodes),
            {
              label: `Delete ${selNodes.length} node(s)`,
              danger: true,
              run: () => canvasStore.getState().deleteSelected(),
            },
            { label: "Rearrange selection", run: () => rearrange(selNodes.map((n) => n.id)) },
          ];
          useApp.getState().openCtxMenu({ x: (e as React.MouseEvent).clientX, y: (e as React.MouseEvent).clientY, items });
        }}
        onEdgeContextMenu={(e, edge) => {
          e.preventDefault();
          useApp.getState().openCtxMenu({
            x: (e as React.MouseEvent).clientX,
            y: (e as React.MouseEvent).clientY,
            items: [
              {
                label: "Delete connection",
                danger: true,
                run: () =>
                  canvasStore.getState().mutate((d) => ({ nodes: d.nodes, edges: d.edges.filter((x) => x.id !== edge.id) })),
              },
            ],
          });
        }}
        onConnectStart={(_, params) => {
          const src = canvasStore.getState().nodes.find((n) => n.id === params.nodeId);
          connectFrom.current = src?.type === "text" ? params.nodeId ?? null : null;
          if (connectFrom.current) document.body.classList.add("noting");
        }}
        onConnectEnd={(event) => {
          document.body.classList.remove("noting");
          const from = connectFrom.current;
          connectFrom.current = null;
          if (!from) return;
          // forgiving notes: dropping anywhere ON a node attaches to it
          const el = (event.target as Element | null)?.closest?.(".react-flow__node");
          const tid = el?.getAttribute("data-id");
          const already = canvasStore.getState().edges.some(
            (x) => x.source === from && x.target === tid && (x.data as { kind?: string } | undefined)?.kind === "note",
          );
          if (tid && tid !== from && !already) {
            canvasStore.getState().onConnect({ source: from, sourceHandle: "note-out", target: tid, targetHandle: "note" } as Connection);
          }
        }}
        disableKeyboardA11y
        onPaneClick={() => {
          useApp.getState().setInspectorNode(null);
          useApp.getState().toggleRight(false);
        }}
        onPaneContextMenu={(e) => {
          e.preventDefault();
          const ev = e as React.MouseEvent;
          const pos = getRf()?.screenToFlowPosition({ x: ev.clientX, y: ev.clientY }) ?? { x: 0, y: 0 };
          useApp.getState().openCtxMenu({
            x: ev.clientX,
            y: ev.clientY,
            items: [{ label: "Add text note", run: () => canvasStore.getState().addTextNode(pos) }],
          });
        }}
        isValidConnection={isValidConnection}
        snapToGrid
        snapGrid={[16, 16]}
        onInit={(rf: ReactFlowInstance) => {
          setRf(rf);
          rf.setViewport(canvasStore.getState().viewport);
        }}
        // Hand tool (or held Space) pans with the left button; otherwise the
        // left button box-selects and middle/right buttons pan.
        panOnDrag={handActive ? true : [1, 2]}
        selectionOnDrag={!handActive}
        nodesDraggable={!handActive}
        deleteKeyCode={null} // Delete goes through our keymap (clean undo history)
        multiSelectionKeyCode="Shift"
        minZoom={0.05}
        maxZoom={2.5}
        proOptions={{ hideAttribution: false }}
        onMoveStart={() => setInteracting(true)}
        onMoveEnd={(_e, viewport) => {
          setInteracting(false);
          canvasStore.getState().setViewport(viewport);
        }}
        onNodeDragStart={() => {
          canvasStore.getState().snapshot(); // one undo step per drag
          setInteracting(true);
        }}
        onNodeDragStop={() => setInteracting(false)}
        onSelectionDragStart={() => {
          canvasStore.getState().snapshot();
          setInteracting(true);
        }}
        onSelectionDragStop={() => setInteracting(false)}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="#26262e" />
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          nodeColor={minimapColor}
          nodeStrokeColor="transparent"
          maskColor="rgba(10, 10, 14, 0.75)"
        />
        <ZoomBadge />
        <Controls position="bottom-right" showInteractive={false} />
      </ReactFlow>
      <PromptAppendModal />
      <EmptyHint />
    </LodProvider>
  );
}
