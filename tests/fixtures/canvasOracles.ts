/**
 * The LEGACY per-card selectors, frozen as ORACLES before the canvas rebuild
 * moves them into one graph index (the rebuild's step P02; the index lands in
 * step C2a and must answer exactly what these answer).
 *
 * Every oracle body below sits between `// <oracle:NAME>` and
 * `// </oracle:NAME>` markers and is a VERBATIM copy of the selector body in
 * its source file (tests/canvasIndex.oracle.test.ts compares the two texts,
 * whitespace-normalized, for as long as the legacy selector still exists).
 * Never edit a body: it is the definition of "today's behaviour". The
 * wrapper around it only supplies the names the body reads (`s`, `id`,
 * `nodeId`, `source`, `target`, `d`).
 *
 *   noteTexts         src/plugins/gen-kit/batchOps.ts   collectNoteTexts (NoteBadge's selector calls it)
 *   stackInfo         src/canvas/stackInfo.ts           useStackInfo's selector
 *   imageGenRefNames  src/canvas/nodes/ImageGenNode.tsx refNames
 *   videoGenRefNames  src/canvas/nodes/VideoGenNode.tsx refNames (its fallback name is "media", the image one's "image")
 *   ingredientCount   src/canvas/nodes/VideoGenNode.tsx ingredientCount
 *   firstFilled       src/canvas/nodes/VideoGenNode.tsx firstFilled
 *   lastFilled        src/canvas/nodes/VideoGenNode.tsx lastFilled
 *   transcribeConnected src/plugins/python-models/nodes/PyTranscribeNode.tsx connected
 *   audioTileSelected src/canvas/nodes/AudioTile.tsx    selected
 *   pyAudioSource     src/plugins/python-models/nodes/PyAudioNode.tsx src
 *   neighborSelected  src/canvas/edges/FlowEdge.tsx     neighborSelected
 *
 * `randomGraph(seed)` is the deterministic graph generator the oracle test
 * and the index's property test share: every node type (the ten bundled ones
 * plus an unregistered type), note / ref (+ slot) / result / link / bare
 * edges, dangling ends, duplicate edges, piles with tied zIndex values,
 * selected flags, names that are missing, blank or not strings.
 */
import type { Edge, Node } from "@xyflow/react";
import type { FlowEdgeData, GenImageData } from "../../src/types";

export interface OracleState {
  nodes: Node[];
  edges: Edge[];
}

export interface StackInfo {
  count: number;
  isTop: boolean;
}

export function oracleNoteTexts(nodes: Node[], edges: Edge[], targetId: string): string[] {
  // <oracle:noteTexts>
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return edges
    .filter((e) => e.target === targetId && (e.data as { kind?: string } | undefined)?.kind === "note")
    .map((e) => byId.get(e.source))
    .filter((n): n is Node => !!n && n.type === "text")
    .map((n) => String((n.data as { text?: string }).text ?? "").trim())
    .filter(Boolean);
  // </oracle:noteTexts>
}

export function oracleStackInfo(s: OracleState, nodeId: string): StackInfo | null {
  // <oracle:stackInfo>
    const node = s.nodes.find((n) => n.id === nodeId);
    if (!node || !(node.data as { stacked?: boolean }).stacked) return null;

    let siblings;
    if (node.type === "genImage") {
      const d = node.data as GenImageData;
      siblings = s.nodes.filter(
        (n) =>
          n.type === "genImage" &&
          (n.data as GenImageData).batchId === d.batchId &&
          (n.data as GenImageData).stacked,
      );
    } else {
      // reference pile: siblings share a ref edge into the same generator
      const myRef = s.edges.find(
        (e) => e.source === nodeId && (e.data as FlowEdgeData | undefined)?.kind === "ref",
      );
      if (!myRef) return null;
      const sibIds = s.edges
        .filter((e) => e.target === myRef.target && (e.data as FlowEdgeData | undefined)?.kind === "ref")
        .map((e) => e.source);
      siblings = s.nodes.filter((n) => sibIds.includes(n.id) && (n.data as { stacked?: boolean }).stacked);
    }
    if (siblings.length < 2) return null;
      const topZ = Math.max(...siblings.map((n) => n.zIndex ?? 0));
      return { count: siblings.length, isTop: (node.zIndex ?? 0) === topZ };
  // </oracle:stackInfo>
}

export function oracleImageGenRefNames(s: OracleState, id: string): string[] {
  // <oracle:imageGenRefNames>
      const ids = s.edges
        .filter((e) => e.target === id && (e.data as FlowEdgeData | undefined)?.kind === "ref")
        .map((e) => e.source);
      return s.nodes
        .filter((n) => ids.includes(n.id))
        .map((n) => String((n.data as { name?: string }).name ?? "image"));
  // </oracle:imageGenRefNames>
}

export function oracleVideoGenRefNames(s: OracleState, id: string): string[] {
  // <oracle:videoGenRefNames>
      const ids = s.edges
        .filter((e) => e.target === id && (e.data as FlowEdgeData | undefined)?.kind === "ref")
        .map((e) => e.source);
      return s.nodes
        .filter((n) => ids.includes(n.id))
        .map((n) => String((n.data as { name?: string }).name ?? "media"));
  // </oracle:videoGenRefNames>
}

export function oracleIngredientCount(s: OracleState, id: string): number {
  return (
    // <oracle:ingredientCount>
    s.edges.filter(
      (e) =>
        e.target === id &&
        (e.data as FlowEdgeData | undefined)?.kind === "ref" &&
        !(e.data as FlowEdgeData | undefined)?.slot,
    ).length
    // </oracle:ingredientCount>
  );
}

export function oracleFirstFilled(s: OracleState, id: string): boolean {
  return (
    // <oracle:firstFilled>
    s.edges.some((e) => e.target === id && (e.data as FlowEdgeData | undefined)?.slot === "first")
    // </oracle:firstFilled>
  );
}

export function oracleLastFilled(s: OracleState, id: string): boolean {
  return (
    // <oracle:lastFilled>
    s.edges.some((e) => e.target === id && (e.data as FlowEdgeData | undefined)?.slot === "last")
    // </oracle:lastFilled>
  );
}

export function oracleTranscribeConnected(s: OracleState, id: string): boolean {
  return (
    // <oracle:transcribeConnected>
    s.edges.some((e) => e.target === id && (e.targetHandle === "in" || e.targetHandle == null))
    // </oracle:transcribeConnected>
  );
}

export function oracleAudioTileSelected(s: OracleState, nodeId: string): boolean {
  return (
    // <oracle:audioTileSelected>
    !!s.nodes.find((n) => n.id === nodeId)?.selected
    // </oracle:audioTileSelected>
  );
}

export function oraclePyAudioSource(s: OracleState, d: { sourceNodeId?: string }): Node | undefined {
  return (
    // <oracle:pyAudioSource>
    s.nodes.find((n) => n.id === d.sourceNodeId)
    // </oracle:pyAudioSource>
  );
}

export function oracleNeighborSelected(s: OracleState, source: string, target: string): boolean {
  // <oracle:neighborSelected>
    for (const n of s.nodes) {
      if ((n.id === source || n.id === target) && n.selected) return true;
    }
    return false;
  // </oracle:neighborSelected>
}

/**
 * Every oracle's name, where its legacy copy lives, and the ANCHOR: the text
 * (compared whitespace-collapsed) that says the legacy WHOLE-GRAPH scan is
 * still there — the selector's opening through its first `s.nodes` /
 * `s.edges` read (for the plain function collectNoteTexts, its signature).
 * An anchor names the scan, not the variable or hook: a rewrite that keeps
 * `useStackInfo` or `const refNames = useCanvas(` but reads the index makes
 * the verbatim check go quiet instead of red.
 */
export const ORACLE_SOURCES: readonly { name: string; file: string; anchor: string }[] = [
  { name: "noteTexts", file: "/src/plugins/gen-kit/batchOps.ts", anchor: "export function collectNoteTexts(nodes: Node[], edges: Edge[], targetId: string): string[] {" },
  { name: "stackInfo", file: "/src/canvas/stackInfo.ts", anchor: "useShallow((s) => { const node = s.nodes.find((n) => n.id === nodeId);" },
  { name: "imageGenRefNames", file: "/src/canvas/nodes/ImageGenNode.tsx", anchor: "const refNames = useCanvas( useShallow((s) => { const ids = s.edges" },
  { name: "videoGenRefNames", file: "/src/canvas/nodes/VideoGenNode.tsx", anchor: "const refNames = useCanvas( useShallow((s) => { const ids = s.edges" },
  { name: "ingredientCount", file: "/src/canvas/nodes/VideoGenNode.tsx", anchor: "const ingredientCount = useCanvas((s) => s.edges.filter(" },
  { name: "firstFilled", file: "/src/canvas/nodes/VideoGenNode.tsx", anchor: "const firstFilled = useCanvas((s) => s.edges.some(" },
  { name: "lastFilled", file: "/src/canvas/nodes/VideoGenNode.tsx", anchor: "const lastFilled = useCanvas((s) => s.edges.some(" },
  { name: "transcribeConnected", file: "/src/plugins/python-models/nodes/PyTranscribeNode.tsx", anchor: "const connected = useCanvas((s) => s.edges.some(" },
  { name: "audioTileSelected", file: "/src/canvas/nodes/AudioTile.tsx", anchor: "const selected = useCanvas((s) => !!s.nodes.find(" },
  { name: "pyAudioSource", file: "/src/plugins/python-models/nodes/PyAudioNode.tsx", anchor: "const src = useCanvas((s) => s.nodes.find(" },
  { name: "neighborSelected", file: "/src/canvas/edges/FlowEdge.tsx", anchor: "const neighborSelected = useCanvas((s) => { for (const n of s.nodes)" },
];

/** Everything the legacy selectors answer for ONE node, in one object (what the index's NodeFacts must reproduce). */
export interface OracleNodeFacts {
  notes: string[];
  stack: StackInfo | null;
  imageGenRefNames: string[];
  videoGenRefNames: string[];
  ingredientCount: number;
  firstFilled: boolean;
  lastFilled: boolean;
  transcribeConnected: boolean;
  selected: boolean;
  /** PyAudioNode's source card id (the selector returns the node; its id is the fact) */
  sourceId: string | null;
}

export function oracleNodeFacts(s: OracleState, node: Node): OracleNodeFacts {
  const src = oraclePyAudioSource(s, node.data as { sourceNodeId?: string });
  return {
    notes: oracleNoteTexts(s.nodes, s.edges, node.id),
    stack: oracleStackInfo(s, node.id),
    imageGenRefNames: oracleImageGenRefNames(s, node.id),
    videoGenRefNames: oracleVideoGenRefNames(s, node.id),
    ingredientCount: oracleIngredientCount(s, node.id),
    firstFilled: oracleFirstFilled(s, node.id),
    lastFilled: oracleLastFilled(s, node.id),
    transcribeConnected: oracleTranscribeConnected(s, node.id),
    selected: oracleAudioTileSelected(s, node.id),
    sourceId: src ? src.id : null,
  };
}

export interface OracleEdgeFacts {
  neighborSelected: boolean;
}

export function oracleEdgeFacts(s: OracleState, edge: Edge): OracleEdgeFacts {
  return { neighborSelected: oracleNeighborSelected(s, edge.source, edge.target) };
}

// ---------------------------------------------------------------------------
// the seeded generator

/** mulberry32 — the same PRNG scripts/perf/seed-page.js uses. */
export function mulberry32(a: number): () => number {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The ten bundled node types plus one whose plugin is gone (I20). Weighted: the pile / note / ref branches need many results and notes. */
export const GRAPH_NODE_TYPES = [
  "text", "text", "text",
  "asset", "asset", "asset",
  "genImage", "genImage", "genImage", "genImage",
  "genVideo", "genVideo",
  "flow.imageGen", "flow.imageGen",
  "flow.videoGen", "flow.videoGen",
  "py.audio",
  "py.transcribe", "py.transcribe",
  "py.transcript",
  "seq.sequence",
  "weather.card",
] as const;

const TEXTS = [undefined, "", "   ", "hello", "  two words  ", "line one\nline two", "note \u2713", "\n\n  trailing\n"];
const NAMES: unknown[] = [undefined, undefined, "", "   ", "clip.mp4", "Ref A", "  spaced  ", 7, "photo.jpg"];
const BATCHES = [undefined, "b1", "b1", "b2", "b3"];
const EDGE_KINDS = ["note", "note", "ref", "ref", "ref", "ref", "result", "link", "none", "bare"] as const;
const SLOTS = [undefined, undefined, undefined, "first", "last"] as const;
const TARGET_HANDLES = [undefined, null, "in", "in", "ref", "ref", "frameFirst", "frameLast", "note"] as const;
const SOURCE_HANDLES = [undefined, "out", "out", "note-out"] as const;
const STATUSES = [undefined, "ready", "ready", "processing", "failed", "idle", "running", "done"] as const;
const KINDS = [undefined, "image", "video", "video", "audio"] as const;

export interface GraphOptions {
  /** node count range (inclusive); default 2..40 */
  minNodes?: number;
  maxNodes?: number;
}

/**
 * One deterministic random graph. Node ids are `n<i>`, edge ids `e<j>`; about
 * 1 edge end in 25 names a node that does not exist (`ghost`), and edges may
 * repeat. The same seed always gives the same graph, byte for byte.
 */
export function randomGraph(seed: number, opts: GraphOptions = {}): OracleState {
  const rnd = mulberry32(seed);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
  const minN = opts.minNodes ?? 2;
  const maxN = opts.maxNodes ?? 40;
  const count = minN + Math.floor(rnd() * (maxN - minN + 1));
  const nodes: Node[] = [];
  for (let i = 0; i < count; i++) {
    const type = pick(GRAPH_NODE_TYPES);
    const data: Record<string, unknown> = {};
    const name = pick(NAMES);
    if (name !== undefined) data.name = name;
    if (type === "text") {
      const t = pick(TEXTS);
      if (t !== undefined) data.text = t;
    } else {
      if (rnd() < 0.45) data.stacked = rnd() < 0.85;
      const status = pick(STATUSES);
      if (status !== undefined) data.status = status;
    }
    if (type === "genImage" || type === "genVideo") {
      const b = pick(BATCHES);
      if (b !== undefined) data.batchId = b;
      data.genId = rnd() < 0.8 ? `n${Math.floor(rnd() * count)}` : "ghost";
      if (rnd() < 0.7) data.blobKey = `blob:${seed}:${i}`;
    }
    if (type === "asset") {
      const k = pick(KINDS);
      if (k !== undefined) data.kind = k;
      if (rnd() < 0.6) data.path = `C:/media/${seed}-${i}.bin`;
    }
    if (type === "py.audio" || type === "py.transcript") {
      const r = rnd();
      if (r < 0.7) data.sourceNodeId = `n${Math.floor(rnd() * count)}`;
      else if (r < 0.85) data.sourceNodeId = "ghost";
      if (type === "py.audio") data.kind = "audio";
    }
    if (type === "flow.videoGen" && rnd() < 0.7) data.mode = rnd() < 0.5 ? "frames" : "ingredients";
    if (type === "seq.sequence") data.sequenceId = `seq-${seed}-${i}`;
    const node: Node = { id: `n${i}`, type, position: { x: Math.round(rnd() * 3000), y: Math.round(rnd() * 2000) }, data };
    const z = rnd();
    if (z < 0.7) node.zIndex = Math.floor(rnd() * 4); // ties on purpose: the top of a pile is "zIndex equals the max"
    const sel = rnd();
    if (sel < 0.2) node.selected = true;
    else if (sel < 0.3) node.selected = false;
    nodes.push(node);
  }
  const textIds = nodes.filter((n) => n.type === "text").map((n) => n.id);
  const end = () => (rnd() < 0.04 ? "ghost" : `n${Math.floor(rnd() * count)}`);
  const edges: Edge[] = [];
  const edgeCount = Math.floor(rnd() * count * 2.2);
  for (let j = 0; j < edgeCount; j++) {
    const kind = pick(EDGE_KINDS);
    const source = kind === "note" && textIds.length && rnd() < 0.75 ? pick(textIds) : end();
    const target = end();
    const edge: Edge = { id: `e${j}`, source, target, type: "flow" };
    const sh = pick(SOURCE_HANDLES);
    if (sh !== undefined) edge.sourceHandle = sh;
    const th = pick(TARGET_HANDLES);
    if (th !== undefined) edge.targetHandle = th;
    if (kind === "none") edge.data = {};
    else if (kind !== "bare") {
      const data: Record<string, unknown> = { kind };
      if (kind === "ref") {
        const slot = pick(SLOTS);
        if (slot !== undefined) data.slot = slot;
        data.deletable = true;
        data.tone = "normal";
      }
      if (kind === "result") {
        data.deletable = false;
        data.tone = rnd() < 0.5 ? "normal" : "dim";
      }
      edge.data = data;
    }
    if (rnd() < 0.1) edge.selected = true;
    edges.push(edge);
    if (rnd() < 0.05) edges.push({ ...edge, id: `e${j}dup` }); // the same connection twice (an old save can hold it)
  }
  return { nodes, edges };
}

/** FNV-1a 32-bit over a string, hex — the digest the oracle test pins. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
