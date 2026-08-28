/**
 * The frame dock: every ready image on this canvas (uploaded stills and
 * generated images, liked first, searchable). Select video generators, hover
 * a tile, hit S or E — the image becomes their start / end frame, with the
 * image node DUPLICATED per generator so one popular frame never fans a
 * dozen edges across the canvas. Re-assigning a slot removes the previous
 * dock-made duplicate along with its edge.
 */
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Heart } from "lucide-react";
import type { Node } from "@xyflow/react";
import { useApp } from "../state/appStore";
import { canvasStore, useCanvas } from "../state/canvasStore";
import { refEdge } from "../canvas/edgeRules";
import { slotEdgeOf } from "../gen/genFeature";
import { usePosterUrl } from "../media/posterUrls";
import { newId } from "../utils/ids";
import { log } from "../terminal/terminalStore";

const SEP = "\u241E";

export function assignFrame(sourceId: string, slot: "first" | "last") {
  const store = canvasStore.getState();
  const source = store.nodes.find((n) => n.id === sourceId);
  if (!source) return;
  const gens = store.nodes.filter((n) => n.type === "videoGen" && n.selected);
  if (gens.length === 0) {
    useApp.getState().toast("Select one or more video generators first");
    return;
  }
  store.snapshot();
  store.mutate(
    (d) => {
      let nodes = [...d.nodes];
      let edges = [...d.edges];
      for (const gen of gens) {
        // out with the old assignment (and its dock-made duplicate)
        const prev = slotEdgeOf(gen.id, slot);
        if (prev) {
          edges = edges.filter((e) => e.id !== prev.id);
          const prevSrc = nodes.find((n) => n.id === prev.source);
          if ((prevSrc?.data as { frameClone?: boolean } | undefined)?.frameClone) {
            nodes = nodes.filter((n) => n.id !== prev.source);
            edges = edges.filter((e) => e.source !== prev.source && e.target !== prev.source);
          }
        }
        // in with a per-generator duplicate
        const clone: Node = {
          id: newId(source.type === "genImage" ? "genimg" : "asset"),
          type: source.type,
          position: { x: gen.position.x - 216, y: gen.position.y + (slot === "first" ? -4 : 156) },
          width: typeof source.width === "number" ? source.width : 176,
          height: typeof source.height === "number" ? source.height : 313,
          data: { ...source.data, selected: false, stacked: false, dimmed: false, genId: undefined, frameClone: true },
        } as Node;
        nodes.push(clone);
        edges.push(refEdge(clone.id, gen.id, slot));
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  log("frames", `${slot === "first" ? "start" : "end"} frame → ${gens.length} video gen(s), one duplicate each`);
}

function DockTile({ node }: { node: Node }) {
  const d = node.data as { name?: string; blobKey?: string; posterKey?: string; liked?: boolean };
  const url = usePosterUrl(d.blobKey ?? d.posterKey);
  return (
    <div className="fd-tile" title={d.name ?? "image"}>
      {url ? <img src={url} alt={d.name ?? ""} /> : <div className="fd-hole" />}
      {d.liked && <Heart size={10} className="fd-heart" fill="currentColor" />}
      <div className="fd-actions">
        <button title="Set as START frame on the selected video gens" onClick={() => assignFrame(node.id, "first")}>
          S
        </button>
        <button title="Set as END frame on the selected video gens" onClick={() => assignFrame(node.id, "last")}>
          E
        </button>
      </div>
    </div>
  );
}

export function LeftPanel() {
  const open = useApp((s) => s.leftOpen);
  const [query, setQuery] = useState("");

  // primitive selector: id/name/liked triplets for ready images on this canvas
  const joined = useCanvas((s) =>
    s.nodes
      .filter((n) => {
        const d = n.data as { kind?: string; status?: string };
        if (n.type === "genImage") return d.status === "ready";
        return n.type === "asset" && d.kind === "image" && d.status === "ready";
      })
      .map((n) => {
        const d = n.data as { name?: string; liked?: boolean };
        return `${n.id}\u0001${d.name ?? ""}\u0001${d.liked ? 1 : 0}`;
      })
      .join(SEP),
  );
  const selCount = useCanvas((s) => s.nodes.filter((n) => n.type === "videoGen" && n.selected).length);
  const nodesRef = useCanvas((s) => s.nodes);

  const tiles = useMemo(() => {
    if (!joined) return [];
    const rows = joined.split(SEP).map((p) => {
      const [id, name, liked] = p.split("\u0001");
      return { id, name, liked: liked === "1" };
    });
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => !q || r.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.liked) - Number(a.liked) || a.name.localeCompare(b.name))
      .map((r) => nodesRef.find((n) => n.id === r.id))
      .filter((n): n is Node => !!n);
  }, [joined, query, nodesRef]);

  if (!open) {
    return (
      <button className="panel-edge-tab left" title="Open the frame dock" onClick={() => useApp.getState().setGalleryDockOpen(true)}>
        <ChevronRight size={14} />
      </button>
    );
  }

  return (
    <aside className="side-panel left">
      <div className="panel-head">
        <span className="panel-title">Frame dock</span>
        <span className="grow" />
        <button className="icon-btn" title="Collapse" onClick={() => useApp.getState().toggleLeft(false)}>
          <ChevronLeft size={15} />
        </button>
      </div>
      <input className="meta-input" placeholder="Search images…" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="fd-hint">
        {selCount > 0
          ? `S / E assigns to ${selCount} selected video gen${selCount === 1 ? "" : "s"} — duplicated per gen`
          : "Select video generators, then hover an image and press S or E"}
      </div>
      <div className="fd-grid">
        {tiles.map((n) => (
          <DockTile key={n.id} node={n} />
        ))}
        {tiles.length === 0 && <div className="nav-note">No ready images on this canvas yet — generate or drop some.</div>}
      </div>
    </aside>
  );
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
  const store = canvasStore.getState();
  const gens = store.nodes.filter((n) => n.type === "videoGen" && n.selected);
  if (gens.length === 0) {
    useApp.getState().toast("Select one or more video generators first");
    return;
  }
  store.snapshot();
  store.mutate(
    (d) => {
      let nodes = [...d.nodes];
      let edges = [...d.edges];
      for (const gen of gens) {
        if (slot !== "ingredient") {
          const prev = slotEdgeOf(gen.id, slot);
          if (prev) {
            edges = edges.filter((e) => e.id !== prev.id);
            const prevSrc = nodes.find((n) => n.id === prev.source);
            if ((prevSrc?.data as { frameClone?: boolean } | undefined)?.frameClone) {
              nodes = nodes.filter((n) => n.id !== prev.source);
              edges = edges.filter((e) => e.source !== prev.source && e.target !== prev.source);
            }
          }
        }
        const clone: Node = {
          id: newId("asset"),
          type: "asset",
          position: {
            x: gen.position.x - 216,
            y: gen.position.y + (slot === "first" ? -4 : slot === "last" ? 156 : 316),
          },
          width: spec.width && spec.height ? Math.min(360, Math.max(100, Math.round((176 * spec.width) / spec.height))) : 176,
          height: 176,
          data: {
            kind: "image",
            status: "ready",
            name: spec.name,
            path: spec.path ?? "",
            blobKey: spec.blobKey,
            posterKey: spec.posterKey,
            width: spec.width,
            height: spec.height,
            frameClone: true,
          },
        } as Node;
        nodes.push(clone);
        edges.push(slot === "ingredient" ? refEdge(clone.id, gen.id) : refEdge(clone.id, gen.id, slot));
      }
      return { nodes, edges };
    },
    { snapshot: false },
  );
  if (typeof requestAnimationFrame !== "undefined") requestAnimationFrame(() => canvasStore.getState().refreshEdges());
  log("frames", `${slot === "ingredient" ? "ingredient" : slot === "first" ? "start frame" : "end frame"} → ${gens.length} gen(s)`);
}
