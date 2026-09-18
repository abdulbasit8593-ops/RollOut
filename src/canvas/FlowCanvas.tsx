/**
 * The canvas itself. This component wires React Flow to our stores:
 *  - nodes/edges + change handlers come from canvasStore
 *  - the active tool decides whether left-drag pans or box-selects
 *  - OS file drops land here and dispatch canvas.ingestFiles (Phase 2: every
 *    user action here is a command; see src/commands/)
 */
import { isReadyAudio, isReadyVideo } from "../kernel/media/pool";
import { useState, useRef, useEffect, useMemo, useSyncExternalStore } from "react";
import { useStoreApi, SelectionMode, Background,
  BackgroundVariant,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type ReactFlowInstance, } from "@xyflow/react";
import { useApp } from "../state/appStore";
import { useCanvasGestures, isGestureActive } from "./useGestures";
import { MAX_ZOOM, MIN_ZOOM } from "./gestures";
import { ZoomToolOverlay } from "./ZoomToolOverlay";
import { planDuration, planModel, planQuantity } from "../plugins/gen-kit/batchOps";
import { dispatch } from "../kernel/commands/bus";
import { commandTitle, hasCommand, run } from "../commands/ui";
import { ASPECTS, clampDuration, imageModelViews, videoModelViews } from "../plugins/gen-kit/catalog";
import { log } from "../plugins/terminal/store";
import { useUpdateNodeInternals, useViewport } from "@xyflow/react";
import { MinusIcon } from "@phosphor-icons/react/dist/csr/Minus";
import { PlusIcon } from "@phosphor-icons/react/dist/csr/Plus";
import { CornersOutIcon } from "@phosphor-icons/react/dist/csr/CornersOut";
import { nodeMenuItems } from "../kernel/registry/ui";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { isTauri, listenForOsFileDrops } from "../platform/platform";
import { looksLikeCanvasJson } from "./canvasJson";
import type { GenImageData } from "../types";
import { FlowEdge } from "./edges/FlowEdge";
import { isValidConnection as edgeRuleValid } from "./edgeRules";
import { nodeTypesTable, subscribeNodeComponents } from "./nodeComponents";
import { cssToken } from "../theme/cssToken";
import { useThemeVersion } from "../theme/useThemeVersion";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { adjustClipboardLabels } from "../inspector/nodeEdits";
import { LodProvider } from "./LodContext";
import { EmptyHint } from "./EmptyHint";
import { clearRf, getRf, setRf } from "./rfInstance";

function isValidConnection(conn: Edge | Connection): boolean {
  return edgeRuleValid(conn, canvasStore.getState().nodes);
}



/** 2026-09-16: a video (or a batch of videos) → its Audio card, or the whole audio → transcriber chain — the python-models plugin's commands, offered by title only. */
function audioItems(selNodes: Node[]): import("../state/appStore").CtxMenuItem[] {
  const ids = selNodes.filter((n) => isReadyVideo(n)).map((n) => n.id);
  if (ids.length === 0 || !hasCommand("py.transcribeVideos")) return [];
  const n = ids.length > 1 ? ` (${ids.length})` : "";
  return [
    { label: commandTitle("py.extractAudio") + n, run: () => void run("py.extractAudio", { nodeIds: ids }) },
    { label: commandTitle("py.transcribeVideos") + n, run: () => void run("py.transcribeVideos", { nodeIds: ids }) },
  ];
}

/** 2026-09-17: the colour grade travels between cards — copy from one, paste onto every selected media card (adjust.copy / adjust.paste) */
function gradeItems(node: Node, selNodes: Node[]): import("../state/appStore").CtxMenuItem[] {
  const media = selNodes.filter((n) => mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) !== null);
  if (media.length === 0) return [];
  const items: import("../state/appStore").CtxMenuItem[] = [];
  if (mediaTypeOf({ id: node.id, type: node.type, data: node.data as Record<string, unknown> })) items.push({ label: "Copy colour grade", run: () => void run("adjust.copy", { nodeId: node.id }) });
  const held = adjustClipboardLabels();
  if (held) {
    const what = held === "grade" ? "the colour grade" : `${held.length} grade parameter${held.length === 1 ? "" : "s"}`;
    items.push({ label: media.length > 1 ? `Paste ${what} → ${media.length} cards` : `Paste ${what}`, run: () => void run("adjust.paste", { nodeIds: media.map((n) => n.id) }) });
  }
  return items;
}

/** The batch section shared by node right-click and selection-box right-click. */
function batchItems(selNodes: Node[]): import("../state/appStore").CtxMenuItem[] {
  const items: import("../state/appStore").CtxMenuItem[] = [];
  const genSel = selNodes.filter((n) => n.type === "flow.imageGen" || n.type === "flow.videoGen");
  if (genSel.length === 0) return items;
  const ids = selNodes.map((n) => n.id);
  const fresh = () => canvasStore.getState().nodes.filter((n) => ids.includes(n.id));

  const qtyIds = planQuantity(selNodes);
  items.push({
    label: `Set quantity (${qtyIds.length})`,
    children: ([1, 2, 3, 4] as const).map((q) => ({
      label: `×${q}`,
      run: () => {
        if (qtyIds.length) void run("canvas.setNodeParams", { nodeIds: qtyIds, patch: { batch: q } });
        log("batch", `quantity ×${q} on ${qtyIds.length} generator(s)`);
      },
    })),
  });
  if (selNodes.some((n) => n.type === "flow.videoGen")) {
    items.push({
      label: "Set duration",
      children: [4, 6, 8, 10].map((sec) => ({
        label: `${sec}s`,
        run: () => {
          const plan = planDuration(fresh(), sec);
          if (plan.apply.length) void run("canvas.setNodeParams", { nodeIds: plan.apply, patch: { durationSec: sec } });
          log("batch", `duration ${sec}s on ${plan.apply.length} video gen(s)${plan.skipped ? ` · ${plan.skipped} skipped (model limit)` : ""}`);
        },
      })),
    });
    items.push({
      label: "Set video model",
      // FP1-1: the menu renders the ACTIVE provider's catalog — no model id lives here
      children: videoModelViews().map((m) => ({
        label: m.name,
        run: () => {
          const vids = planModel(fresh(), "flow.videoGen");
          for (const id of vids) {
            const cur = canvasStore.getState().nodes.find((n) => n.id === id)?.data as { durationSec?: number };
            void run("canvas.setNodeParams", { nodeIds: [id], patch: { videoModel: m.id, durationSec: clampDuration(m.id, cur?.durationSec ?? 8) } });
          }
          log("batch", `video model ${m.name} on ${vids.length} gen(s)`);
        },
      })),
    });
  }
  if (selNodes.some((n) => n.type === "flow.imageGen")) {
    items.push({
      label: "Set image model",
      children: imageModelViews().map((m) => ({
        label: m.name,
        run: () => {
          const imgs = planModel(fresh(), "flow.imageGen");
          if (imgs.length) void run("canvas.setNodeParams", { nodeIds: imgs, patch: { model: m.id } });
          log("batch", `image model ${m.name} on ${imgs.length} gen(s)`);
        },
      })),
    });
  }
  if (selNodes.some((n) => n.type === "flow.imageGen")) {
    items.push({
      label: "Set aspect ratio",
      children: ASPECTS.map((a) => ({
        label: a,
        run: () => {
          const imgs = planModel(fresh(), "flow.imageGen");
          if (imgs.length) void run("canvas.setNodeParams", { nodeIds: imgs, patch: { aspect: a } });
          log("batch", `aspect ${a} on ${imgs.length} image gen(s)`);
        },
      })),
    });
  }
  items.push({
    label: "Append to prompts…",
    run: () => useApp.getState().setPromptAppend({ ids: genSel.map((g) => g.id) }),
  });
  if (selNodes.some((n) => n.type === "flow.videoGen")) {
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
              run: () => void run("gen.assignFrame", { sourceId: img.id, slot }),
            }))
          : [{ label: "No images on this canvas yet", run: () => {} }],
      });
    }
  }
  items.push({
    label: `Run all (${genSel.length})`,
    run: () => {
      for (const g of genSel) void dispatch("gen.run", { genId: g.id });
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
      void run("canvas.appendPrompts", { genIds: target.ids, text: add });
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

/** 2026-09-17: the zoom pill at the canvas's bottom-right — out · the percentage (click = 100 %) · in · fit; every button a view.* command (I18) */
function ZoomControls() {
  const { zoom } = useViewport();
  return (
    <div className="zoom-ctl nodrag nopan" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <button className="zoom-ctl-btn" title="Zoom out (Ctrl+−)" onClick={() => void run("view.zoomOut", {})}>
        <MinusIcon size={13} weight="bold" />
      </button>
      <button className="zoom-ctl-pct" title="Zoom level — click for 100 %" onClick={() => void run("view.zoomTo", { zoom: 1 })}>
        {Math.round(zoom * 100)}%
      </button>
      <button className="zoom-ctl-btn" title="Zoom in (Ctrl+=)" onClick={() => void run("view.zoomIn", {})}>
        <PlusIcon size={13} weight="bold" />
      </button>
      <span className="zoom-ctl-sep" />
      <button className="zoom-ctl-btn" title="Fit everything in view (Shift+1)" onClick={() => void run("view.fitAll", {})}>
        <CornersOutIcon size={13} weight="bold" />
      </button>
    </div>
  );
}

/** a card that carries media (decided from its manifest — never a type literal) */
const isMediaNode = (n: Node) => mediaTypeOf({ id: n.id, type: n.type, data: (n.data ?? {}) as Record<string, unknown> }) !== null;

export function FlowCanvas() {
  const nodes = useCanvas((s) => s.nodes);
  const edges = useCanvas((s) => s.edges);
  const onNodesChange = useCanvas((s) => s.onNodesChange);
  const onEdgesChange = useCanvas((s) => s.onEdgesChange);

  const tool = useApp((s) => s.tool);
  const spaceHeld = useApp((s) => s.spaceHeld);
  const setInteracting = useApp((s) => s.setInteracting);
  const handActive = tool === "hand" || spaceHeld;
  const zoomActive = tool === "zoom" && !spaceHeld; // Figma's Z tool: the overlay takes the pointer
  const connectFrom = useRef<string | null>(null);
  const dragStart = useRef<{ id: string; x: number; y: number } | null>(null);
  const rfStore = useStoreApi();
  useCanvasGestures(rfStore); // 2026-09-16: every wheel / pinch over the canvas (scroll pans, Ctrl + wheel and pinch zoom, smoothed)
  const selIdsJoined = useCanvas((s) => s.nodes.filter((n) => n.selected).map((n) => n.id).join(","));
  // RF v12 drops edges created in the same tick as their nodes and never
  // retries — so whenever a node finishes measuring, remap the edges array
  // to force revalidation. This is what "arrows only after Rearrange" was.
  const measuredCount = useCanvas((s) => s.nodes.filter((n) => n.measured).length);
  useEffect(() => {
    if (measuredCount > 0) canvasStore.getState().refreshEdges();
  }, [measuredCount]);
  // 2026-09-17: the ONE rule for arrows — every node that APPEARS gets its handles re-measured by React Flow
  // (updateNodeInternals) on the next frames and the edges are remapped after it, so an edge created in the
  // same tick as its card (an Audio card, a sequence card, a transcriber) is never dropped for a missing handle
  const updateNodeInternals = useUpdateNodeInternals();
  const idsJoined = useCanvas((s) => s.nodes.map((n) => n.id).join(","));
  const knownIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    const ids = idsJoined ? idsJoined.split(",") : [];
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
  }, [idsJoined, updateNodeInternals]);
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
      (x) => (pendingFocus.key === "id" ? x.id === pendingFocus.value : (x.data as Record<string, unknown>)[pendingFocus.key] === pendingFocus.value),
    );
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

  // Phase 6/7: the type → component table is generated from the registered manifests and the host-side
  // component registry; a plugin registering a node type after mount updates it (useSyncExternalStore)
  const nodeTypes = useSyncExternalStore(subscribeNodeComponents, nodeTypesTable, nodeTypesTable);
  useThemeVersion(); // the dots and the minimap mask read theme tokens (Phase 7)
  const edgeTypes = useMemo(() => ({ flow: FlowEdge }), []);

  // One click = select (the Inspector shows it); double click = fullscreen; piles expand;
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
    if (d.stacked) return void run("gen.expandStack", { nodeId: node.id });
    if (d.dimmed && (node.type === "genImage" || node.type === "genVideo")) {
      return void run("gen.recollapseBatch", { genId: d.genId!, batchId: d.batchId! });
    }
    // FP3-1: a single click on a media card opens the Inspector alone (its subpanel closed); the selection itself is React Flow's
    if (isMediaNode(node)) void run("inspector.reveal", { sub: false });
  };
  const onNodeDoubleClick = (_e: React.MouseEvent, node: Node) => {
    // FP3-1: a double click opens the Inspector WITH its subpanel; fullscreen is the preview's double-click, Shift+F, or the card's button
    if (!isMediaNode(node)) return;
    void run("inspector.reveal", { sub: true });
    if (hasCommand("studio.toggleCanvasTimeline")) void run("studio.toggleCanvasTimeline", { open: true }); // 2026-09-17: the Inspector plays it, the strip under the canvas shows its timeline
  };

  // Right-click menu: pile actions when relevant, Rearrange always. With a
  // multi-selection, Rearrange covers the whole selection's section.
  const onNodeContextMenu = (e: React.MouseEvent, node: Node) => {
    e.preventDefault();
    const d = node.data as { stacked?: boolean; dimmed?: boolean };
    const items: import("../state/appStore").CtxMenuItem[] = [];
    if (d.stacked) {
      items.push({ label: "Expand pile", run: () => void run("gen.expandStack", { nodeId: node.id }) });
      if ((node.type === "genImage" || node.type === "genVideo") && d.dimmed) {
        const g = node.data as GenImageData;
        items.push({ label: "Delete unselected", danger: true, run: () => void run("gen.deleteUnpicked", { genId: g.genId, batchId: g.batchId }) });
      }
    }
    if (isReadyVideo(node) || isReadyAudio(node)) { // the kernel pool predicate (Phase 5, G11) — the same one Studio and the bridge use
      items.push({ label: "Send to Library", run: () => void run("library.sendNodeToLibrary", { nodeId: node.id }) });
    }
    // the active provider's media doors (2026-09-08): a ready image can be
    // uploaded to it; a card it made can be re-downloaded at another quality.
    // The labels are the commands' titles — core never spells a provider name.
    {
      const md = node.data as { kind?: string; status?: string; provider?: { id?: string; mediaId?: string } };
      const readyImage = md.status === "ready" && ((node.type === "asset" && md.kind === "image") || node.type === "genImage");
      if (readyImage && !md.provider?.mediaId && hasCommand("flow.uploadMedia")) {
        items.push({ label: commandTitle("flow.uploadMedia"), run: () => void run("flow.uploadMedia", { nodeId: node.id }) });
      }
      if (md.provider?.mediaId && hasCommand("flow.pickDownload")) {
        const at = { x: e.clientX, y: e.clientY };
        items.push({ label: commandTitle("flow.pickDownload"), run: () => void run("flow.pickDownload", { nodeId: node.id, ...at }) });
      }
    }
    const selIds = canvasStore
      .getState()
      .nodes.filter((n) => n.selected)
      .map((n) => n.id);
    const scope = selIds.length > 0 ? Array.from(new Set([...selIds, node.id])) : [node.id];

    // ---- batch operations: ≥2 selected nodes incl. the clicked one ----
    const selNodes = canvasStore.getState().nodes.filter((n) => scope.includes(n.id));
    items.push(...audioItems(selNodes));
    items.push(...gradeItems(node, selNodes));
    // 2026-09-17: the plugins' rows (the sequence node's "Edit in a sequence" / "Add to the current sequence" …) — a registry, never a type literal here
    {
      const like = (n: Node) => ({ id: n.id, type: n.type, data: (n.data ?? {}) as Record<string, unknown> });
      items.push(...(nodeMenuItems({ clicked: like(node), nodes: selNodes.map(like) }) as import("../state/appStore").CtxMenuItem[]));
    }
    const genSel = selNodes.filter((n) => n.type === "flow.imageGen" || n.type === "flow.videoGen");
    if (genSel.length >= 1) items.push(...batchItems(node.selected ? selNodes : [node]));
    {
      const imgs = selNodes.filter((n) => n.type === "asset" && (n.data as { kind?: string }).kind === "image").map((n) => n.id);
      if (imgs.length === 1) {
        items.push(
          { label: "→ Video gen · START frame", run: () => void run("gen.spawnFrameGenerators", { imageIds: imgs, slot: "first" }) },
          { label: "→ Video gen · END frame", run: () => void run("gen.spawnFrameGenerators", { imageIds: imgs, slot: "last" }) },
          { label: "→ Video gen · ingredient", run: () => void run("gen.spawnIngredientGenerators", { imageIds: imgs, kind: "flow.videoGen", mode: "one" }) },
          { label: "→ Image gen · ingredient", run: () => void run("gen.spawnIngredientGenerators", { imageIds: imgs, kind: "flow.imageGen", mode: "one" }) },
        );
      } else if (imgs.length > 1) {
        items.push(
          { label: `Each of ${imgs.length} → video gen (START)`, run: () => void run("gen.spawnFrameGenerators", { imageIds: imgs, slot: "first" }) },
          { label: `Each of ${imgs.length} → video gen (END)`, run: () => void run("gen.spawnFrameGenerators", { imageIds: imgs, slot: "last" }) },
          { label: "Each → video gen (ingredient)", run: () => void run("gen.spawnIngredientGenerators", { imageIds: imgs, kind: "flow.videoGen", mode: "each" }) },
          { label: `All → ONE video gen (ingredients)`, run: () => void run("gen.spawnIngredientGenerators", { imageIds: imgs, kind: "flow.videoGen", mode: "one" }) },
          { label: `All → ONE image gen (ingredients)`, run: () => void run("gen.spawnIngredientGenerators", { imageIds: imgs, kind: "flow.imageGen", mode: "one" }) },
        );
      }
    }
    // Phase 12 provenance: a result card can point at its run and replay its
    // RECORDED settings ("Show run" needs a runId — pre-Phase-12 cards have none)
    if (node.type === "genImage" || node.type === "genVideo") {
      const prov = node.data as { runId?: string };
      if (typeof prov.runId === "string" && prov.runId) {
        items.push({ label: "Show run", run: () => void run("run.show", { runId: prov.runId! }) });
      }
      items.push({ label: "Re-run with same settings", run: () => void run("gen.rerun", { nodeId: node.id }) });
    }
    items.push({
      label: scope.length > 1 ? `Delete ${scope.length} node(s)` : "Delete",
      danger: true,
      run: () => void run("canvas.deleteNodes", { nodeIds: scope }),
    });
    useApp.getState().openCtxMenu({ x: e.clientX, y: e.clientY, items });
  };

  // The project gate unmounts this component: forget the React Flow instance (C3).
  useEffect(() => () => clearRf(), []);

  // OS file drops -> asset nodes at the drop point.
  useEffect(() => {
    return listenForOsFileDrops((files, client) => {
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
    });
  }, []);

  return (
    <LodProvider>
      <ReactFlow
        className={handActive ? "tool-hand" : zoomActive ? "tool-zoom" : ""}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={{ type: "flow" }}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={(c) => void dispatch("canvas.connect", c)}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onNodeContextMenu={onNodeContextMenu}
        selectionMode={SelectionMode.Partial}
        onSelectionContextMenu={(e, selNodes) => {
          e.preventDefault();
          const items = [
            ...batchItems(selNodes),
            ...audioItems(selNodes),
            ...gradeItems(selNodes[0], selNodes),
            {
              label: `Delete ${selNodes.length} node(s)`,
              danger: true,
              run: () => void run("canvas.deleteSelection"),
            },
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
                run: () => void run("canvas.deleteEdge", { edgeId: edge.id }),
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
            void dispatch("canvas.connect", { source: from, sourceHandle: "note-out", target: tid, targetHandle: "note" });
          }
        }}
        disableKeyboardA11y
        onPaneContextMenu={(e) => {
          e.preventDefault();
          const ev = e as React.MouseEvent;
          const pos = getRf()?.screenToFlowPosition({ x: ev.clientX, y: ev.clientY }) ?? { x: 0, y: 0 };
          useApp.getState().openCtxMenu({
            x: ev.clientX,
            y: ev.clientY,
            items: [{ label: "Add text note", run: () => void run("canvas.addTextNote", { pos }) }],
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
        // left button box-selects and middle/right buttons pan. The zoom tool's overlay takes the left button.
        panOnDrag={handActive ? true : [1, 2]}
        selectionOnDrag={!handActive && !zoomActive}
        nodesDraggable={!handActive && !zoomActive}
        // 2026-09-16: wheels and pinches are the gesture engine's (useCanvasGestures — scroll pans, Ctrl + wheel / pinch zooms,
        // the mouse mode's wheel zooms, all smoothed by the clock); React Flow keeps only touch-screen pinches (d3's touch path).
        // Double-click zoom stays off: node double-click opens the Inspector.
        panOnScroll={false}
        zoomOnScroll={false}
        zoomOnPinch
        zoomOnDoubleClick={false}
        deleteKeyCode={null} // Delete goes through our keymap (clean undo history)
        multiSelectionKeyCode="Shift"
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        proOptions={{ hideAttribution: false }}
        onMoveStart={() => {
          if (!isGestureActive()) setInteracting(true); // the engine holds the flag itself; setViewport fires these per frame
        }}
        onMoveEnd={(_e, viewport) => {
          if (isGestureActive()) return;
          setInteracting(false);
          canvasStore.getState().setViewport(viewport);
        }}
        onNodeDragStart={(_e, node) => {
          canvasStore.getState().snapshot(); // one undo step per drag
          setInteracting(true);
          dragStart.current = { id: node.id, x: node.position.x, y: node.position.y };
        }}
        onNodeDragStop={(e, node) => {
          setInteracting(false);
          // 2026-09-17: a card released over the timeline strip under the canvas DROPS there (the strip's own event; the plugin listens) and stays where it was
          const me = e as unknown as { clientX?: number; clientY?: number };
          if (typeof me.clientX !== "number" || typeof me.clientY !== "number") return;
          const start = dragStart.current;
          dragStart.current = null;
          if (!start || start.id !== node.id) return;
          const ids = node.selected ? canvasStore.getState().nodes.filter((n) => n.selected).map((n) => n.id) : [node.id];
          const restore = () => canvasStore.getState().mutate((d) => ({ edges: d.edges, nodes: d.nodes.map((n) => (n.id === node.id ? { ...n, position: { x: start.x, y: start.y } } : n)) }), { snapshot: false });
          // 2026-09-18: the lanes' BOX decides (the dragged card itself sits under the pointer, so elementFromPoint never saw the lanes)
          const lanes = document.querySelector<HTMLElement>(".canvas-tl-open .tl-lanes");
          const r = lanes?.getBoundingClientRect();
          if (lanes && r && me.clientX >= r.left && me.clientX <= r.right && me.clientY >= r.top && me.clientY <= r.bottom) {
            restore();
            (lanes.closest(".canvas-tl-open") ?? lanes).dispatchEvent(new CustomEvent("bcv:card-drop", { detail: { nodeIds: ids, x: me.clientX, y: me.clientY }, bubbles: true }));
            return;
          }
          // a card dropped ON a sequence card joins that sequence (duck-typed on data.sequenceId; the plugin's command by name)
          if (hasCommand("seq.addTo")) {
            const hit = document.elementsFromPoint(me.clientX, me.clientY).map((el) => (el as HTMLElement).closest?.(".react-flow__node")).find((el) => el && !ids.includes((el as HTMLElement).dataset.id ?? "")) as HTMLElement | undefined;
            const targetId = hit?.dataset.id;
            const target = targetId ? canvasStore.getState().nodes.find((n) => n.id === targetId) : undefined;
            if (target && typeof (target.data as { sequenceId?: unknown }).sequenceId === "string") {
              restore();
              void run("seq.addTo", { nodeIds: ids, sequenceNodeId: target.id });
            }
          }
        }}
        onSelectionDragStart={() => {
          canvasStore.getState().snapshot();
          setInteracting(true);
        }}
        onSelectionDragStop={() => setInteracting(false)}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color={cssToken("--grid-dot")} />
        {/* 2026-09-17: no minimap — the user does not want one for now (the manifests' minimapColor stays for a later one) */}
        <ZoomControls />
        {zoomActive && <ZoomToolOverlay />}
      </ReactFlow>
      <PromptAppendModal />
      <EmptyHint />
    </LodProvider>
  );
}
