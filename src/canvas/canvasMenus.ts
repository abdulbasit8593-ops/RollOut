/**
 * The canvas's right-click menus, as pure builders: a selection in, the rows out.
 * Moved verbatim out of FlowCanvas (rebuild step C1) so the React Flow handlers
 * can be module functions and the rows can be pinned by a test
 * (tests/canvasMenus.test.ts). The handlers in flowHandlers.ts only call
 * preventDefault and open the menu these return.
 *
 * Every row dispatches a command (I18). Plugin commands are offered by title
 * and feature detection only (hasCommand / commandTitle, I15); the plugins' own
 * rows come from the nodeMenus registry, never a type literal here.
 */
import type { Edge, Node, XYPosition } from "@xyflow/react";
import { isReadyAudio, isReadyImage, isReadyVideo } from "../kernel/media/pool";
import { planDuration, planModel, planQuantity } from "../plugins/gen-kit/batchOps";
import { dispatch } from "../kernel/commands/bus";
import { commandTitle, hasCommand, run } from "../commands/ui";
import { ASPECTS, clampDuration, imageModelViews, videoModelViews } from "../plugins/gen-kit/catalog";
import { log } from "../plugins/terminal/store";
import { nodeMenuItems } from "../kernel/registry/ui";
import { canvasStore } from "../state/canvasStore";
import { useApp, type CtxMenuItem } from "../state/appStore";
import type { GenImageData } from "../types";
import { mediaTypeOf } from "../kernel/registry/inspectorSections";
import { adjustClipboardLabels } from "../inspector/nodeEdits";

/** 2026-09-16: a video (or a batch of videos) → its Audio card, or the whole audio → transcriber chain — the python-models plugin's commands, offered by title only. */
export function audioItems(selNodes: Node[]): CtxMenuItem[] {
  const ids = selNodes.filter((n) => isReadyVideo(n)).map((n) => n.id);
  if (ids.length === 0 || !hasCommand("py.transcribeVideos")) return [];
  const n = ids.length > 1 ? ` (${ids.length})` : "";
  return [
    { label: commandTitle("py.extractAudio") + n, run: () => void run("py.extractAudio", { nodeIds: ids }) },
    { label: commandTitle("py.transcribeVideos") + n, run: () => void run("py.transcribeVideos", { nodeIds: ids }) },
  ];
}

/** 2026-09-17: the colour grade travels between cards — copy from one, paste onto every selected media card (adjust.copy / adjust.paste) */
export function gradeItems(node: Node, selNodes: Node[]): CtxMenuItem[] {
  const media = selNodes.filter((n) => mediaTypeOf({ id: n.id, type: n.type, data: n.data as Record<string, unknown> }) !== null);
  if (media.length === 0) return [];
  const items: CtxMenuItem[] = [];
  if (mediaTypeOf({ id: node.id, type: node.type, data: node.data as Record<string, unknown> })) items.push({ label: "Copy colour grade", run: () => void run("adjust.copy", { nodeId: node.id }) });
  const held = adjustClipboardLabels();
  if (held) {
    const what = held === "grade" ? "the colour grade" : `${held.length} grade parameter${held.length === 1 ? "" : "s"}`;
    items.push({ label: media.length > 1 ? `Paste ${what} → ${media.length} cards` : `Paste ${what}`, run: () => void run("adjust.paste", { nodeIds: media.map((n) => n.id) }) });
  }
  return items;
}

/** The batch section shared by node right-click and selection-box right-click. */
export function batchItems(selNodes: Node[]): CtxMenuItem[] {
  const items: CtxMenuItem[] = [];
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
        (n) => isReadyImage(n) && !(n.data as { frameClone?: boolean }).frameClone, // usable image media (R5), never a status word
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

/**
 * A card's right-click rows: pile actions when relevant, the media doors, the
 * batch section for the selection it belongs to, the plugins' rows, Delete.
 * `at` is the click's client position (the provider's download picker opens there).
 */
export function nodeMenu(node: Node, at: XYPosition): CtxMenuItem[] {
  const d = node.data as { stacked?: boolean; dimmed?: boolean; liked?: boolean; picked?: boolean };
  const items: CtxMenuItem[] = [];
  // the card wears no heart / check / fullscreen buttons: a ready media card offers them here (and the Inspector offers fullscreen)
  const ready = !d.stacked && (isReadyVideo(node) || isReadyImage(node));
  if (ready) {
    items.push({ label: d.liked ? "Unlike" : "Like", run: () => void run("gen.toggleLike", { nodeId: node.id }) });
    if (node.type === "genImage" || node.type === "genVideo") items.push({ label: d.picked ? "Unpick" : "Pick this take", run: () => void run("gen.togglePick", { nodeId: node.id }) });
    items.push({ label: "Fullscreen", hint: "Shift+F", run: () => void run("media.fullscreen", { nodeId: node.id }) });
  }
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
    const md = node.data as { provider?: { id?: string; mediaId?: string } };
    const readyImage = isReadyImage(node);
    if (readyImage && !md.provider?.mediaId && hasCommand("flow.uploadMedia")) {
      items.push({ label: commandTitle("flow.uploadMedia"), run: () => void run("flow.uploadMedia", { nodeId: node.id }) });
    }
    if (md.provider?.mediaId && hasCommand("flow.pickDownload")) {
      const pos = { x: at.x, y: at.y };
      items.push({ label: commandTitle("flow.pickDownload"), run: () => void run("flow.pickDownload", { nodeId: node.id, ...pos }) });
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
    items.push(...(nodeMenuItems({ clicked: like(node), nodes: selNodes.map(like) }) as CtxMenuItem[]));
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
  return items;
}

/** The selection box's right-click rows (React Flow passes the boxed nodes). */
export function selectionMenu(selNodes: Node[]): CtxMenuItem[] {
  return [
    ...batchItems(selNodes),
    ...audioItems(selNodes),
    ...gradeItems(selNodes[0], selNodes),
    {
      label: `Delete ${selNodes.length} node(s)`,
      danger: true,
      run: () => void run("canvas.deleteSelection"),
    },
  ];
}

/** An arrow's right-click rows. */
export function edgeMenu(edge: Edge): CtxMenuItem[] {
  return [
    {
      label: "Delete connection",
      danger: true,
      run: () => void run("canvas.deleteEdge", { edgeId: edge.id }),
    },
  ];
}

/** The empty pane's right-click rows; `pos` is the click in flow coordinates. */
export function paneMenu(pos: XYPosition): CtxMenuItem[] {
  return [{ label: "Add text", run: () => void run("canvas.addTextNote", { pos }) }];
}
